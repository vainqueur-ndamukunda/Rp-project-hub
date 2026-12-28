import { IsNotEmpty, IsString, Matches } from 'class-validator';

export class ClaimStartDto {
  @IsString()
  @IsNotEmpty()
  @Matches(/^[A-Za-z0-9/-]{3,64}$/)
  registrationNumber!: string;
}

export class SupervisorClaimStartDto {
  @IsString()
  @IsNotEmpty()
  @Matches(/^[A-Za-z0-9/-]{3,64}$/)
  employeeNumber!: string;
}
