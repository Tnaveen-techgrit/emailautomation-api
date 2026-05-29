import { Injectable, Logger } from '@nestjs/common';
import axios from 'axios';
import * as fs from 'fs';
import * as path from 'path';
import * as sharp from 'sharp';

@Injectable()
export class OpenRouterService {
  private readonly logger = new Logger(OpenRouterService.name);
  private readonly apiKey = process.env.OPENROUTER_API_KEY || process.env.API_TOKEN;
  private readonly apiUrl = 'https://openrouter.ai/api/v1/chat/completions';

  async generateGreetingCard(
    templatePath: string, 
    photoPath: string, 
    name: string, 
    greeting: string,
    imageConfig?: any,
    nameConfig?: any,
    greetingConfig?: any
  ): Promise<Buffer> {
    if (!this.apiKey) throw new Error('OpenRouter API Key missing');

    let finalBuffer: Buffer;

    try {
      this.logger.log(`Designer Agent: Synthesizing Elite card for ${name}...`);

      const templateBase64 = fs.readFileSync(templatePath).toString('base64');
      const photoBase64 = fs.readFileSync(photoPath).toString('base64');

      // Vision-Design Step
      const visionResponse = await axios.post(this.apiUrl, {
        model: 'google/gemini-flash-1.5',
        messages: [{
          role: 'user',
          content: [
            {
              type: 'text',
              text: `You are an elite graphic designer. Target the grey circular placeholder in this template. Instruct FLUX PRO to in-paint the face from the provided photo into that circle. Replace '[Employee Name]' with '${name}'. Maintain all TechGrit branding and footer info exactly. Respond with ONLY the Flux prompt.`
            },
            { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${templateBase64}` } },
            { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${photoBase64}` } }
          ]
        }]
      }, { headers: { 'Authorization': `Bearer ${this.apiKey}` } });

      const designPrompt = visionResponse.data.choices[0].message.content.trim();

      // Generation Step
      const genResponse = await axios.post(this.apiUrl, {
        model: 'black-forest-labs/flux-1-pro',
        messages: [{ role: 'user', content: designPrompt }],
      }, { headers: { 'Authorization': `Bearer ${this.apiKey}` } });

      let finalImageUrl = null;
      const msg = genResponse.data.choices[0].message;
      if (msg.images?.[0]) finalImageUrl = msg.images[0].image_url?.url || msg.images[0].url || msg.images[0];
      else if (msg.content) {
        const match = msg.content.match(/https?:\/\/[^\s\)]+/);
        if (match) finalImageUrl = match[0];
      }

      if (finalImageUrl) {
        const imageRes = await axios.get(finalImageUrl, { responseType: 'arraybuffer' });
        finalBuffer = Buffer.from(imageRes.data);
      } else {
        throw new Error('No image URL in response');
      }

    } catch (error) {
      this.logger.error('AI synthesis error, using precision Sharp fallback');
      finalBuffer = await this.generateWithSharp(templatePath, photoPath, name, greeting, imageConfig, nameConfig, greetingConfig);
    }

    // ALWAYS SAVE THE MASTERPIECE
    try {
      const processedDir = path.join(process.cwd(), 'uploads', 'processed');
      if (!fs.existsSync(processedDir)) fs.mkdirSync(processedDir, { recursive: true });
      const fileName = `elite_card_${Date.now()}_${name.replace(/\s+/g, '_')}.png`;
      fs.writeFileSync(path.join(processedDir, fileName), finalBuffer);
      this.logger.log(`Card archived at: uploads/processed/${fileName}`);
    } catch (saveErr) {
      this.logger.error('Failed to archive card:', saveErr.message);
    }

    return finalBuffer;
  }

  private async generateWithSharp(templatePath, photoPath, name, greeting, imageConfig, nameConfig, greetingConfig) {
    const templateMetadata = await sharp(templatePath).metadata();
    const tWidth = templateMetadata.width || 1000;
    const tHeight = templateMetadata.height || 1000;
    
    const scaleX = tWidth / 1000;
    const scaleY = tHeight / 1000;

    const photoWidth = Math.round((imageConfig?.width || 350) * scaleX);
    const photoHeight = Math.round((imageConfig?.height || 350) * scaleY);
    const photoX = Math.round((imageConfig?.x || 325) * scaleX);
    const photoY = Math.round((imageConfig?.y || 150) * scaleY);

    const roundedCorners = Buffer.from(`<svg><rect x="0" y="0" width="${photoWidth}" height="${photoHeight}" rx="${photoWidth/2}" ry="${photoHeight/2}"/></svg>`);
    const processedPhoto = await sharp(photoPath)
      .resize(photoWidth, photoHeight, { fit: 'cover' })
      .composite([{ input: roundedCorners, blend: 'dest-in' }])
      .png()
      .toBuffer();

    const nameSvg = `
      <svg width="${tWidth}" height="${tHeight}">
        <text 
          x="${Math.round((nameConfig?.x || 500) * scaleX)}" 
          y="${Math.round((nameConfig?.y || 700) * scaleY)}" 
          text-anchor="middle" 
          style="fill: ${nameConfig?.color || '#FF7B00'}; font-size: ${Math.round((nameConfig?.fontSize || 54) * scaleY)}px; font-weight: bold; font-family: Arial;"
        >${name}</text>
        <text 
          x="${Math.round((greetingConfig?.x || 500) * scaleX)}" 
          y="${Math.round((greetingConfig?.y || 820) * scaleY)}" 
          text-anchor="middle" 
          style="fill: ${greetingConfig?.color || '#4D4D4D'}; font-size: ${Math.round((greetingConfig?.fontSize || 28) * scaleY)}px; font-family: Arial;"
        >${greeting}</text>
      </svg>`;

    return await sharp(templatePath)
      .composite([
        { input: processedPhoto, top: photoY, left: photoX },
        { input: Buffer.from(nameSvg), top: 0, left: 0 }
      ])
      .png()
      .toBuffer();
  }
}
