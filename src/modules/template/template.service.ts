import { Injectable, OnModuleInit, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Template } from './entities/template.entity';
import { CreateTemplateDto, UpdateTemplateDto } from './dto/template.dto';
import * as sharp from 'sharp';
import * as path from 'path';
import * as fs from 'fs';

@Injectable()
export class TemplateService implements OnModuleInit {
  private readonly logger = new Logger(TemplateService.name);

  constructor(
    @InjectRepository(Template)
    private templateRepo: Repository<Template>,
  ) {}

  async onModuleInit() {
    await this.seedTemplates();
  }

  private async seedTemplates() {
    const count = await this.templateRepo.count();
    if (count > 0) return;

    this.logger.log('Seeding default professional templates...');

    const uploadsDir = path.join(process.cwd(), 'uploads');
    if (!fs.existsSync(uploadsDir)) {
      fs.mkdirSync(uploadsDir, { recursive: true });
    }

    // 1. Birthday Template (Modern Gradient)
    const bdayFilename = 'default-birthday.png';
    const bdayPath = path.join(uploadsDir, bdayFilename);
    if (!fs.existsSync(bdayPath)) {
      const svg = `
        <svg width="800" height="600">
          <defs>
            <linearGradient id="grad1" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" style="stop-color:#6366f1;stop-opacity:1" />
              <stop offset="100%" style="stop-color:#a855f7;stop-opacity:1" />
            </linearGradient>
          </defs>
          <rect width="800" height="600" fill="url(#grad1)" />
          <circle cx="400" cy="200" r="145" fill="white" fill-opacity="0.2" />
          <text x="400" y="500" font-family="sans-serif" font-size="60" font-weight="bold" fill="white" text-anchor="middle">HAPPY BIRTHDAY</text>
        </svg>
      `;
      await sharp(Buffer.from(svg)).png().toFile(bdayPath);
    }

    await this.templateRepo.save({
      name: 'Modern Birthday',
      type: 'birthday',
      subject: 'Happy Birthday {NAME}!',
      htmlContent: '<p>Wishing you a fantastic day filled with joy and celebration! Happy Birthday!</p>',
      imageUrl: `http://localhost:3001/uploads/${bdayFilename}`,
      imageConfig: { x: 260, y: 60, width: 280, height: 280 },
      nameConfig: { x: 400, y: 440, fontSize: 42, color: '#ffffff' },
      greetingTemplate: 'Happy {AGE}{ORDINAL} Birthday!',
      greetingConfig: { x: 400, y: 510, fontSize: 24, color: '#f3f4f6' },
      isDefault: true
    });

    // 2. Anniversary Template (Elegant Gold)
    const annivFilename = 'default-anniversary.png';
    const annivPath = path.join(uploadsDir, annivFilename);
    if (!fs.existsSync(annivPath)) {
      const svg = `
        <svg width="800" height="600">
          <rect width="800" height="600" fill="#1f2937" />
          <path d="M 0 400 Q 400 300 800 400 L 800 600 L 0 600 Z" fill="#fbbf24" fill-opacity="0.1" />
          <text x="80" y="100" font-family="sans-serif" font-size="40" font-weight="bold" fill="#fbbf24">WORK ANNIVERSARY</text>
          <line x1="80" y1="120" x2="300" y2="120" stroke="#fbbf24" stroke-width="4" />
        </svg>
      `;
      await sharp(Buffer.from(svg)).png().toFile(annivPath);
    }

    await this.templateRepo.save({
      name: 'Elegant Anniversary',
      type: 'anniversary',
      subject: 'Happy Work Anniversary {NAME}!',
      htmlContent: '<p>Congratulations on another successful year with the team! We appreciate your hard work.</p>',
      imageUrl: `http://localhost:3001/uploads/${annivFilename}`,
      imageConfig: { x: 80, y: 160, width: 260, height: 260 },
      nameConfig: { x: 80, y: 480, fontSize: 38, color: '#fbbf24' },
      greetingTemplate: 'Happy {YEARS}{ORDINAL} Anniversary!',
      greetingConfig: { x: 80, y: 530, fontSize: 22, color: '#d1d5db' },
      isDefault: true
    });

    this.logger.log('Templates seeded successfully.');
  }

  create(createTemplateDto: CreateTemplateDto) {
    const template = this.templateRepo.create(createTemplateDto);
    return this.templateRepo.save(template);
  }

  findAll() {
    return this.templateRepo.find();
  }

  async findByType(type: 'birthday' | 'anniversary') {
    const defaultTemplate = await this.templateRepo.findOneBy({ type, isDefault: true });
    if (defaultTemplate) return defaultTemplate;
    return this.templateRepo.findOneBy({ type });
  }

  async setDefault(id: number) {
    const template = await this.templateRepo.findOneBy({ id });
    if (!template) return null;

    // Reset all other defaults for this type
    await this.templateRepo.update({ type: template.type }, { isDefault: false });
    
    // Set this one as default
    await this.templateRepo.update(id, { isDefault: true });
    return this.templateRepo.findOneBy({ id });
  }

  update(id: number, updateTemplateDto: UpdateTemplateDto) {
    return this.templateRepo.update(id, updateTemplateDto);
  }

  remove(id: number) {
    return this.templateRepo.delete(id);
  }

  renderTemplate(template: Template, variables: Record<string, string>) {
    let content = template.htmlContent;
    Object.entries(variables).forEach(([key, value]) => {
      const regex = new RegExp(`\\{${key}\\}`, 'g');
      content = content.replace(regex, value);
    });
    return content;
  }
}
