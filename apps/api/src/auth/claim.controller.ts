import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { ClaimService } from './claim.service';
import { CurrentIdentity } from './current-user.decorator';
import { AuthIdentity } from './auth.types';
import { AllowUnprofiled } from './allow-unprofiled.decorator';
import { ClaimStartDto, SupervisorClaimStartDto } from './dto/claim.dto';
import { Public } from './public.decorator';

@ApiTags('claim')
@Controller()
export class ClaimController {
  constructor(private readonly claimService: ClaimService) {}

  @Public()
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @Get('trainees/lookup/:registrationNumber')
  lookupTrainee(@Param('registrationNumber') registrationNumber: string) {
    return this.claimService.lookupTrainee(registrationNumber);
  }

  @Public()
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @Get('supervisors/lookup/:employeeNumber')
  lookupSupervisor(@Param('employeeNumber') employeeNumber: string) {
    return this.claimService.lookupSupervisor(employeeNumber);
  }

  @Public()
  @Throttle({ default: { limit: 5, ttl: 600000 } })
  @Post('auth/claim/start')
  startTraineeClaim(@Body() dto: ClaimStartDto) {
    return this.claimService.startTraineeClaim(dto.registrationNumber);
  }

  @ApiBearerAuth()
  @AllowUnprofiled()
  @Post('auth/claim/complete')
  completeTraineeClaim(@Body() dto: ClaimStartDto, @CurrentIdentity() identity: AuthIdentity) {
    return this.claimService.completeTraineeClaim(dto.registrationNumber, identity);
  }

  @Public()
  @Throttle({ default: { limit: 5, ttl: 600000 } })
  @Post('auth/claim/supervisor/start')
  startSupervisorClaim(@Body() dto: SupervisorClaimStartDto) {
    return this.claimService.startSupervisorClaim(dto.employeeNumber);
  }

  @ApiBearerAuth()
  @AllowUnprofiled()
  @Post('auth/claim/supervisor/complete')
  completeSupervisorClaim(@Body() dto: SupervisorClaimStartDto, @CurrentIdentity() identity: AuthIdentity) {
    return this.claimService.completeSupervisorClaim(dto.employeeNumber, identity);
  }
}
