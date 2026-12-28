import { IsNotEmpty, IsString, Matches } from 'class-validator';

export class RegistrationLookupDto {
  @IsString()
  @IsNotEmpty()
  @Matches(/^[A-Za-z0-9/-]{3,64}$/)
  registrationNumber!: string;
}
