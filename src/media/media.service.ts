import { randomUUID } from 'node:crypto';
import {
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import {
  BadRequestException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

const ALLOWED_TYPES: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

const UPLOAD_EXPIRES_SECONDS = 300;
const READ_EXPIRES_SECONDS = 900;

@Injectable()
export class MediaService {
  private client: S3Client | null = null;

  constructor(private readonly config: ConfigService) {}

  private getS3Config() {
    const region = this.config.get<string>('AWS_REGION')?.trim();
    const bucket = this.config.get<string>('AWS_S3_BUCKET')?.trim();
    const accessKeyId = this.config.get<string>('AWS_ACCESS_KEY_ID')?.trim();
    const secretAccessKey = this.config
      .get<string>('AWS_SECRET_ACCESS_KEY')
      ?.trim();

    if (!region || !bucket || !accessKeyId || !secretAccessKey) {
      return null;
    }

    return { region, bucket, accessKeyId, secretAccessKey };
  }

  private getClient(): { client: S3Client; bucket: string } | null {
    const cfg = this.getS3Config();
    if (!cfg) return null;

    if (!this.client) {
      this.client = new S3Client({
        region: cfg.region,
        credentials: {
          accessKeyId: cfg.accessKeyId,
          secretAccessKey: cfg.secretAccessKey,
        },
      });
    }

    return { client: this.client, bucket: cfg.bucket };
  }

  private prepareUploadTarget(
    organizationId: string,
    taskId: string,
    rawContentType?: string,
  ) {
    const s3 = this.getClient();
    if (!s3) {
      throw new ServiceUnavailableException(
        'AWS S3 media storage is not configured.',
      );
    }

    const contentType = (rawContentType || 'image/jpeg')
      .trim()
      .toLowerCase();
    const ext = ALLOWED_TYPES[contentType];
    if (!ext) {
      throw new BadRequestException(
        'Unsupported image type. Use image/jpeg, image/png, or image/webp.',
      );
    }

    const objectKey = `orgs/${organizationId}/tasks/${taskId.toLowerCase()}/${randomUUID()}.${ext}`;
    return { s3, objectKey, contentType };
  }

  async createUploadUrl(params: {
    organizationId: string;
    taskId: string;
    contentType?: string;
  }) {
    const { s3, objectKey, contentType } = this.prepareUploadTarget(
      params.organizationId,
      params.taskId,
      params.contentType,
    );
    const command = new PutObjectCommand({
      Bucket: s3.bucket,
      Key: objectKey,
      ContentType: contentType,
    });

    const uploadUrl = await getSignedUrl(s3.client, command, {
      expiresIn: UPLOAD_EXPIRES_SECONDS,
    });

    return {
      uploadUrl,
      objectKey,
      contentType,
      expiresIn: UPLOAD_EXPIRES_SECONDS,
    };
  }

  async uploadBuffer(params: {
    organizationId: string;
    taskId: string;
    buffer: Buffer;
    contentType?: string;
  }): Promise<{ objectKey: string }> {
    if (!params.buffer || params.buffer.length === 0) {
      throw new BadRequestException('Captured photo is empty.');
    }

    const { s3, objectKey, contentType } = this.prepareUploadTarget(
      params.organizationId,
      params.taskId,
      params.contentType,
    );
    await s3.client.send(
      new PutObjectCommand({
        Bucket: s3.bucket,
        Key: objectKey,
        Body: params.buffer,
        ContentType: contentType,
      }),
    );

    return { objectKey };
  }

  async getReadUrl(objectKey: string): Promise<string | null> {
    const s3 = this.getClient();
    if (!s3 || !objectKey) return null;

    const command = new GetObjectCommand({
      Bucket: s3.bucket,
      Key: objectKey,
    });

    return getSignedUrl(s3.client, command, {
      expiresIn: READ_EXPIRES_SECONDS,
    });
  }
}
