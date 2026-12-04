import { BadRequestException, Body, Controller, Post, Req, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ConfigService } from '@nestjs/config';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { NotificationService } from '../notifications/notification.service';

const DEFAULT_SUPPORT_EMAILS = ['Subhashnee.Thakur@quana.ai', 'prasoon.mishra@quana.ai'];

@Controller('support')
@UseGuards(JwtAuthGuard)
export class SupportController {
  constructor(
    private readonly notifications: NotificationService,
    private readonly config: ConfigService,
  ) {}

  /** Report a bug: a description, a screenshot, or both. */
  @Post('bug')
  @UseInterceptors(FileInterceptor('image', {
    limits: { fileSize: 5 * 1024 * 1024 },
    fileFilter: (_req, file, cb) => {
      if (!/^image\/(png|jpe?g|webp|gif)$/.test(file.mimetype)) {
        cb(new BadRequestException('Attach a PNG, JPG, WebP or GIF image.'), false);
        return;
      }
      cb(null, true);
    },
  }))
  async reportBug(
    @Req() req,
    @Body('message') message: string | undefined,
    @Body('type') type: string | undefined,
    @UploadedFile() image?: Express.Multer.File,
  ) {
    const kind = (type || '').trim().slice(0, 120);
    const text = (message || '').trim().slice(0, 4000);
    if (!kind && !text && !image) {
      throw new BadRequestException('Choose what went wrong, write it, or attach an image.');
    }
    const headline = kind || (text ? text.split('\n')[0].slice(0, 80) : 'Screenshot attached');
    const to = (this.config.get<string>('SUPPORT_EMAILS') || '').split(',').map((s) => s.trim()).filter(Boolean);
    const delivered = await this.notifications.sendSupportEmail(
      to.length ? to : DEFAULT_SUPPORT_EMAILS,
      `[Travelogue bug] ${headline}`,
      `Reported by: ${req.user.contact || req.user.id}\n\nProblem type: ${kind || 'Written by user'}\n\nWhat went wrong:\n${text || kind || '(see attached image)'}`,
      image ? [{ filename: image.originalname || 'screenshot.png', content: image.buffer, contentType: image.mimetype }] : [],
    );
    return { success: true, delivered };
  }
}
