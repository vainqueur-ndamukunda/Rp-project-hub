import { Body, Controller, Get, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/current-user.decorator';
import { Roles } from '../auth/roles.decorator';
import { AcademicAdminService } from './academic-admin.service';
import {
  AssignSupervisorDto,
  BulkAssignSupervisorsDto,
  ImportTraineesDto,
  RegisterSupervisorDto,
  RegisterTraineeDto,
} from './dto/hod.dto';

@ApiTags('hod')
@ApiBearerAuth()
@Roles('HOD', 'ADMIN')
@Controller('hod')
export class HodController {
  constructor(private readonly admin: AcademicAdminService) {}

  @Get('reference')
  getReferenceData(@CurrentUser() user: AuthUser) {
    return this.admin.getReferenceData(user);
  }

  @Get('trainees')
  listTrainees(@CurrentUser() user: AuthUser) {
    return this.admin.listTrainees(user);
  }

  @Post('trainees')
  registerTrainee(@CurrentUser() user: AuthUser, @Body() dto: RegisterTraineeDto) {
    return this.admin.registerTrainee(user, dto);
  }

  @Post('trainees/import')
  importTrainees(@CurrentUser() user: AuthUser, @Body() dto: ImportTraineesDto) {
    return this.admin.importTrainees(user, dto.csv, Boolean(dto.dryRun));
  }

  @Get('supervisors')
  listSupervisors(@CurrentUser() user: AuthUser) {
    return this.admin.listSupervisors(user);
  }

  @Post('supervisors')
  registerSupervisor(@CurrentUser() user: AuthUser, @Body() dto: RegisterSupervisorDto) {
    return this.admin.registerSupervisor(user, dto);
  }

  @Get('assignments')
  listAssignments(@CurrentUser() user: AuthUser) {
    return this.admin.listAssignments(user);
  }

  @Post('assignments')
  assignSupervisor(@CurrentUser() user: AuthUser, @Body() dto: AssignSupervisorDto) {
    return this.admin.assignSupervisor(user, dto);
  }

  @Post('assignments/bulk')
  bulkAssignSupervisors(@CurrentUser() user: AuthUser, @Body() dto: BulkAssignSupervisorsDto) {
    return this.admin.bulkAssignSupervisors(user, dto);
  }
}
