import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { AuditService } from '../common/audit/audit.service';
import { DatabaseService } from '../database/database.service';
import { SettingsService } from '../settings/settings.service';
import { SupabaseService } from '../supabase/supabase.service';
import { AuthIdentity } from './auth.types';

interface TraineeRecord {
  id: string;
  registration_number: string;
  full_name: string;
  institutional_email: string;
  claimed_profile_id: string | null;
  department_name: string;
  programme_name: string | null;
  technology_name: string | null;
  qualification_name: string;
  academic_year_label: string;
}

interface SupervisorRecord {
  id: string;
  employee_number: string;
  full_name: string;
  email: string;
  is_active: boolean;
  profile_id: string | null;
  department_name: string;
}

@Injectable()
export class ClaimService {
  constructor(
    private readonly db: DatabaseService,
    private readonly supabase: SupabaseService,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
  ) {}

  private async getTraineeRecord(registrationNumber: string, unclaimedOnly: boolean): Promise<TraineeRecord> {
    const result = await this.db.query<TraineeRecord>(
      `SELECT t.id, t.registration_number, t.full_name, t.institutional_email, t.claimed_profile_id,
              d.name AS department_name, pr.name AS programme_name, te.name AS technology_name,
              ql.name AS qualification_name, ay.label AS academic_year_label
       FROM public.trainees t
       JOIN public.departments d ON d.id = t.department_id
       JOIN public.qualification_levels ql ON ql.id = t.qualification_level_id
       JOIN public.academic_years ay ON ay.id = t.academic_year_id
       LEFT JOIN public.programmes pr ON pr.id = t.programme_id
       LEFT JOIN public.technologies te ON te.id = t.technology_id
       WHERE lower(t.registration_number) = lower($1)`,
      [registrationNumber.trim()],
    );
    const row = result.rows[0];
    if (!row) {
      throw new NotFoundException('No trainee record found for that registration number');
    }
    if (unclaimedOnly && row.claimed_profile_id) {
      throw new NotFoundException('No unclaimed trainee record found for that registration number');
    }
    return row;
  }

  private async getUnclaimedTrainee(registrationNumber: string): Promise<TraineeRecord> {
    return this.getTraineeRecord(registrationNumber, true);
  }

  private async getSupervisorRecord(employeeNumber: string, unclaimedOnly: boolean): Promise<SupervisorRecord> {
    const result = await this.db.query<SupervisorRecord>(
      `SELECT s.id, s.employee_number, s.full_name, s.email, s.is_active, s.profile_id,
              d.name AS department_name
       FROM public.supervisors s
       JOIN public.departments d ON d.id = s.department_id
       WHERE lower(s.employee_number) = lower($1)`,
      [employeeNumber.trim()],
    );
    const row = result.rows[0];
    if (!row) {
      throw new NotFoundException('No supervisor record found for that employee number');
    }
    if (unclaimedOnly && row.profile_id) {
      throw new NotFoundException('No unclaimed supervisor record found for that employee number');
    }
    if (unclaimedOnly && !row.is_active) {
      throw new ConflictException('Supervisor record is inactive');
    }
    return row;
  }

  private async getUnclaimedSupervisor(employeeNumber: string): Promise<SupervisorRecord> {
    return this.getSupervisorRecord(employeeNumber, true);
  }

  private async getAllowedDomains(): Promise<string[]> {
    return this.settings.getConfiguredEmailDomains();
  }

  private assertDomainInList(email: string, allowedDomains: string[]): void {
    const domain = email.split('@')[1]?.toLowerCase();
    if (!domain || !allowedDomains.includes(domain)) {
      throw new BadRequestException(
        'Institutional email domain is not in the configured allow-list',
      );
    }
  }

  private maskEmail(email: string): string {
    const [local = '', domain = ''] = email.split('@');
    const visible = local.slice(0, Math.min(2, local.length));
    return `${visible}${'*'.repeat(Math.max(2, local.length - visible.length))}@${domain}`;
  }

  async lookupTrainee(registrationNumber: string) {
    const allowedDomains = await this.getAllowedDomains();
    const row = await this.getUnclaimedTrainee(registrationNumber);
    this.assertDomainInList(row.institutional_email, allowedDomains);
    return {
      registrationNumber: row.registration_number,
      fullName: row.full_name,
      maskedInstitutionalEmail: this.maskEmail(row.institutional_email),
      department: row.department_name,
      programme: row.programme_name,
      technology: row.technology_name,
      qualificationLevel: row.qualification_name,
      academicYear: row.academic_year_label,
    };
  }

  async lookupSupervisor(employeeNumber: string) {
    const allowedDomains = await this.getAllowedDomains();
    const row = await this.getUnclaimedSupervisor(employeeNumber);
    this.assertDomainInList(row.email, allowedDomains);
    return {
      employeeNumber: row.employee_number,
      fullName: row.full_name,
      maskedInstitutionalEmail: this.maskEmail(row.email),
      department: row.department_name,
    };
  }

  /**
   * Sends an institutional email OTP via Supabase Auth. The OTP is never returned
   * to the backend or browser; the browser verifies it directly with Supabase Auth.
   */
  async startTraineeClaim(registrationNumber: string): Promise<{ email: string }> {
    const allowedDomains = await this.getAllowedDomains();
    const row = await this.getUnclaimedTrainee(registrationNumber);
    this.assertDomainInList(row.institutional_email, allowedDomains);
    await this.sendOtp(row.institutional_email, row.full_name);
    return { email: row.institutional_email };
  }

  async startSupervisorClaim(employeeNumber: string): Promise<{ email: string }> {
    const allowedDomains = await this.getAllowedDomains();
    const row = await this.getUnclaimedSupervisor(employeeNumber);
    this.assertDomainInList(row.email, allowedDomains);
    await this.sendOtp(row.email, row.full_name);
    return { email: row.email };
  }

  private async sendOtp(email: string, fullName: string): Promise<void> {
    const { error } = await this.supabase.getClient().auth.signInWithOtp({
      email,
      options: { shouldCreateUser: true, data: { full_name: fullName } },
    });
    if (error) {
      throw new ServiceUnavailableException(`Could not send institutional email OTP: ${error.message}`);
    }
  }

  async completeTraineeClaim(registrationNumber: string, authUser: AuthIdentity) {
    if (!authUser.emailConfirmed) {
      throw new UnauthorizedException('Institutional email OTP must be verified first');
    }
    const target = await this.getTraineeRecord(registrationNumber, false);
    // Verify the OTP-proven email matches the pre-registered institutional email before
    // revealing any claim state for the record.
    this.assertSameVerifiedEmail(authUser, target.institutional_email);
    this.assertDomainInList(target.institutional_email, await this.getAllowedDomains());
    if (target.claimed_profile_id) {
      throw new ConflictException('Trainee already claimed');
    }

    return this.db.withTransaction(async (client) => {
      const locked = await client.query<{ id: string; full_name: string; institutional_email: string; claimed_profile_id: string | null }>(
        `SELECT id, full_name, institutional_email, claimed_profile_id
         FROM public.trainees WHERE lower(registration_number) = lower($1) FOR UPDATE`,
        [registrationNumber.trim()],
      );
      const row = locked.rows[0];
      if (!row) {
        throw new NotFoundException('No trainee record found for that registration number');
      }
      if (row.claimed_profile_id) {
        throw new ConflictException('Trainee already claimed');
      }
      await this.createProfileForClaim(client, authUser.id, row.full_name, row.institutional_email, 'TRAINEE');
      await client.query(
        `UPDATE public.trainees SET claimed_profile_id = $1, claimed_at = now() WHERE id = $2`,
        [authUser.id, row.id],
      );
      await this.audit.write(
        {
          actorProfileId: authUser.id,
          action: 'TRAINEE_CLAIMED',
          entityType: 'TRAINEE',
          entityId: row.id,
          metadata: { registrationNumber },
        },
        client,
      );
      return { profileId: authUser.id, traineeId: row.id, role: 'TRAINEE' as const };
    });
  }

  async completeSupervisorClaim(employeeNumber: string, authUser: AuthIdentity) {
    if (!authUser.emailConfirmed) {
      throw new UnauthorizedException('Institutional email OTP must be verified first');
    }
    const target = await this.getSupervisorRecord(employeeNumber, false);
    this.assertSameVerifiedEmail(authUser, target.email);
    this.assertDomainInList(target.email, await this.getAllowedDomains());
    if (target.profile_id) {
      throw new ConflictException('Supervisor already claimed');
    }
    if (!target.is_active) {
      throw new ConflictException('Supervisor record is inactive');
    }

    return this.db.withTransaction(async (client) => {
      const locked = await client.query<{ id: string; full_name: string; email: string; profile_id: string | null; is_active: boolean }>(
        `SELECT id, full_name, email, profile_id, is_active
         FROM public.supervisors WHERE lower(employee_number) = lower($1) FOR UPDATE`,
        [employeeNumber.trim()],
      );
      const row = locked.rows[0];
      if (!row) {
        throw new NotFoundException('No supervisor record found for that employee number');
      }
      if (row.profile_id) {
        throw new ConflictException('Supervisor already claimed');
      }
      if (!row.is_active) {
        throw new ConflictException('Supervisor record is inactive');
      }
      await this.createProfileForClaim(client, authUser.id, row.full_name, row.email, 'SUPERVISOR');
      await client.query(
        `UPDATE public.supervisors SET profile_id = $1 WHERE id = $2`,
        [authUser.id, row.id],
      );
      await this.audit.write(
        {
          actorProfileId: authUser.id,
          action: 'SUPERVISOR_CLAIMED',
          entityType: 'SUPERVISOR',
          entityId: row.id,
          metadata: { employeeNumber },
        },
        client,
      );
      return { profileId: authUser.id, supervisorId: row.id, role: 'SUPERVISOR' as const };
    });
  }

  private assertSameVerifiedEmail(authUser: AuthIdentity, expectedEmail: string): void {
    if (authUser.email.trim().toLowerCase() !== expectedEmail.trim().toLowerCase()) {
      throw new UnauthorizedException(
        'Verified institutional email does not match the pre-registered record',
      );
    }
  }

  private async createProfileForClaim(
    client: import('pg').PoolClient,
    profileId: string,
    fullName: string,
    email: string,
    role: 'TRAINEE' | 'SUPERVISOR',
  ): Promise<void> {
    const existing = await client.query('SELECT 1 FROM public.profiles WHERE id = $1', [profileId]);
    if (existing.rowCount && existing.rowCount > 0) {
      throw new ConflictException('This Auth account is already linked to a profile');
    }
    await client.query(
      `INSERT INTO public.profiles (id, full_name, email, role)
       VALUES ($1, $2, $3, $4)`,
      [profileId, fullName, email.toLowerCase(), role],
    );
  }
}
