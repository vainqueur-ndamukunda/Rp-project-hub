import { Type } from 'class-transformer';
import {
  IsArray,
  IsEmail,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { IsPostgresUuid } from '../../common/validators/postgres-uuid.decorator';

export class RegisterTraineeDto {
  @IsString() @IsNotEmpty() @Matches(/^[A-Za-z0-9/-]{3,64}$/)
  registrationNumber!: string;

  @IsString() @IsNotEmpty() @MaxLength(200)
  fullName!: string;

  @IsEmail()
  institutionalEmail!: string;

  @IsPostgresUuid()
  academicOfferingId!: string;

  @IsPostgresUuid()
  academicYearId!: string;
}

export class RegisterSupervisorDto {
  @IsOptional() @IsString() @Matches(/^[A-Za-z0-9/-]{3,64}$/)
  employeeNumber?: string;

  @IsString() @IsNotEmpty() @MaxLength(200)
  fullName!: string;

  @IsEmail()
  email!: string;

  @IsPostgresUuid()
  departmentId!: string;

  @IsOptional() @IsPostgresUuid() programmeId?: string;
  @IsOptional() @IsPostgresUuid() technologyId?: string;
  @IsOptional() @IsInt() @Min(1) maxWorkloadOverride?: number;
}

export class ImportTraineesDto {
  @IsString() @IsNotEmpty()
  csv!: string;

  @IsOptional()
  dryRun?: boolean;
}

export class AssignSupervisorDto {
  @IsPostgresUuid()
  traineeId!: string;

  @IsPostgresUuid()
  supervisorId!: string;

  @IsOptional() @IsString() @MaxLength(500)
  reason?: string;
}

export class BulkAssignSupervisorsDto {
  @IsArray() @IsNotEmpty() @ValidateNested({ each: true }) @Type(() => AssignSupervisorDto)
  items!: AssignSupervisorDto[];
}
