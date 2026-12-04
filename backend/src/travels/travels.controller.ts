import { Body, Controller, Delete, Get, Param, Post, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { TravelsService } from './travels.service';
import { CreateTravelDto } from './dto/create-travel.dto';

@Controller('travels')
@UseGuards(JwtAuthGuard)
export class TravelsController {
  constructor(private readonly travelsService: TravelsService) {}

  @Get()
  async list(@Req() req) {
    return this.travelsService.list(req.user.id);
  }

  @Get('active')
  async active(@Req() req) {
    return this.travelsService.getActive(req.user.id);
  }

  @Post()
  async create(@Req() req, @Body() dto: CreateTravelDto) {
    return this.travelsService.create(req.user.id, dto);
  }

  @Get(':id')
  async get(@Req() req, @Param('id') id: string) {
    return this.travelsService.get(req.user.id, id);
  }

  @Delete(':id')
  async remove(@Req() req, @Param('id') id: string) {
    return this.travelsService.remove(req.user.id, id);
  }

  @Post(':id/end')
  async end(@Req() req, @Param('id') id: string) {
    return this.travelsService.end(req.user.id, id);
  }

  @Post(':id/submit')
  async submit(@Req() req, @Param('id') id: string) {
    return this.travelsService.submit(req.user.id, id);
  }
}
