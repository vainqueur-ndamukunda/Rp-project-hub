import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/current-user.decorator';
import { Roles } from '../auth/roles.decorator';
import { CreateProjectDto, ListProjectsQueryDto, UpdateProjectDto } from './dto/projects.dto';
import { ProjectsService } from './projects.service';

@ApiTags('projects')
@ApiBearerAuth()
@Controller('projects')
export class ProjectsController {
  constructor(private readonly projects: ProjectsService) {}

  @Post()
  @Roles('TRAINEE')
  createProject(@CurrentUser() user: AuthUser, @Body() dto: CreateProjectDto) {
    return this.projects.createProject(user, dto);
  }

  @Get()
  listProjects(@CurrentUser() user: AuthUser, @Query() query: ListProjectsQueryDto) {
    return this.projects.listProjects(user, query);
  }

  @Get(':projectId')
  getProject(@CurrentUser() user: AuthUser, @Param('projectId') projectId: string) {
    return this.projects.getProjectDetail(user, projectId);
  }

  @Patch(':projectId')
  @Roles('TRAINEE')
  updateProject(
    @CurrentUser() user: AuthUser,
    @Param('projectId') projectId: string,
    @Body() dto: UpdateProjectDto,
  ) {
    return this.projects.updateProject(user, projectId, dto);
  }
}
