import { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import { env, featureFlags } from './env'
import logger from './logger'
import { normalizeError } from './error-handler'

interface R2Config {
  endpoint: string
  accessKeyId: string
  secretAccessKey: string
  bucketName: string
  publicUrl: string
}

interface UploadResult {
  success: boolean
  url?: string
  key?: string
  error?: {
    code: string
    message: string
  }
}

interface PresignedUrlResult {
  success: boolean
  url?: string
  expiresAt?: number
  error?: {
    code: string
    message: string
  }
}

class R2Client {
  private client: S3Client | null = null
  private config: R2Config | null = null

  constructor() {
    if (featureFlags.ASSET_STORE === 'R2') {
      this.initializeClient()
    }
  }

  private initializeClient() {
    try {
      this.config = {
        endpoint: process.env.R2_ENDPOINT || '',
        accessKeyId: process.env.R2_ACCESS_KEY_ID || '',
        secretAccessKey: process.env.R2_SECRET_ACCESS_KEY || '',
        bucketName: process.env.R2_BUCKET_NAME || '',
        publicUrl: process.env.R2_PUBLIC_URL || '',
      }

      // 验证必需的配置
      const missingKeys = Object.entries(this.config)
        .filter(([key, value]) => !value)
        .map(([key]) => key)

      if (missingKeys.length > 0) {
        throw new Error(`Missing R2 configuration: ${missingKeys.join(', ')}`)
      }

      this.client = new S3Client({
        region: 'auto',
        endpoint: this.config.endpoint,
        credentials: {
          accessKeyId: this.config.accessKeyId,
          secretAccessKey: this.config.secretAccessKey,
        },
      })

      logger.info('R2 client initialized successfully', {
        bucket: this.config.bucketName,
        endpoint: this.config.endpoint,
      })
    } catch (error) {
      logger.error('Failed to initialize R2 client', {
        error: error instanceof Error ? error.message : 'Unknown error',
      })
      throw error
    }
  }

  /**
   * 上传文件到 R2
   */
  async uploadFile(
    key: string,
    buffer: Buffer,
    contentType: string,
    metadata: Record<string, any> = {}
  ): Promise<UploadResult> {
    if (!this.client || !this.config) {
      return {
        success: false,
        error: {
          code: 'R2_NOT_CONFIGURED',
          message: 'R2 client not configured',
        },
      }
    }

    try {
      // 确保所有 metadata 值都是字符串
      const sanitizedMetadata: Record<string, string> = {}
      for (const [k, v] of Object.entries(metadata)) {
        sanitizedMetadata[k] = String(v || '')
      }

      const command = new PutObjectCommand({
        Bucket: this.config.bucketName,
        Key: key,
        Body: buffer,
        ContentType: contentType,
        Metadata: sanitizedMetadata,
      })

      await this.client.send(command)

      const url = `${this.config.publicUrl}/${key}`

      logger.info('File uploaded to R2', {
        key,
        contentType,
        size: buffer.length,
        url,
      })

      return {
        success: true,
        url,
        key,
      }
    } catch (error) {
      const appError = normalizeError(error)
      logger.error('Failed to upload file to R2', {
        key,
        error: appError.message,
      })

      return {
        success: false,
        error: {
          code: 'R2_UPLOAD_FAILED',
          message: appError.message,
        },
      }
    }
  }

  /**
   * 生成预签名 URL（用于下载）
   */
  async generatePresignedUrl(
    key: string,
    expiresInSeconds: number = 24 * 60 * 60 // 默认 24 小时
  ): Promise<PresignedUrlResult> {
    if (!this.client || !this.config) {
      return {
        success: false,
        error: {
          code: 'R2_NOT_CONFIGURED',
          message: 'R2 client not configured',
        },
      }
    }

    try {
      const command = new GetObjectCommand({
        Bucket: this.config.bucketName,
        Key: key,
      })

      const url = await getSignedUrl(this.client, command, {
        expiresIn: expiresInSeconds,
      })

      const expiresAt = Date.now() + expiresInSeconds * 1000

      logger.info('Generated presigned URL', {
        key,
        expiresInSeconds,
        expiresAt,
      })

      return {
        success: true,
        url,
        expiresAt,
      }
    } catch (error) {
      const appError = normalizeError(error)
      logger.error('Failed to generate presigned URL', {
        key,
        error: appError.message,
      })

      return {
        success: false,
        error: {
          code: 'PRESIGNED_URL_FAILED',
          message: appError.message,
        },
      }
    }
  }

  /**
   * 删除文件
   */
  async deleteFile(key: string): Promise<{ success: boolean; error?: { code: string; message: string } }> {
    if (!this.client || !this.config) {
      return {
        success: false,
        error: {
          code: 'R2_NOT_CONFIGURED',
          message: 'R2 client not configured',
        },
      }
    }

    try {
      const command = new DeleteObjectCommand({
        Bucket: this.config.bucketName,
        Key: key,
      })

      await this.client.send(command)

      logger.info('File deleted from R2', { key })

      return { success: true }
    } catch (error) {
      const appError = normalizeError(error)
      logger.error('Failed to delete file from R2', {
        key,
        error: appError.message,
      })

      return {
        success: false,
        error: {
          code: 'R2_DELETE_FAILED',
          message: appError.message,
        },
      }
    }
  }

  /**
   * 检查 R2 服务健康状况
   */
  async checkHealth(): Promise<{
    status: 'healthy' | 'degraded' | 'unhealthy'
    details: Record<string, any>
  }> {
    if (!this.client || !this.config) {
      return {
        status: 'unhealthy',
        details: {
          error: 'R2 client not configured',
          configured: false,
        },
      }
    }

    try {
      // 尝试列出 bucket 来测试连接
      const testKey = `health-check-${Date.now()}.txt`
      const testBuffer = Buffer.from('health check')
      
      // 上传测试文件
      const uploadResult = await this.uploadFile(testKey, testBuffer, 'text/plain')
      
      if (!uploadResult.success) {
        return {
          status: 'unhealthy',
          details: {
            error: 'Upload test failed',
            uploadError: uploadResult.error,
          },
        }
      }

      // 生成预签名 URL 测试
      const presignedResult = await this.generatePresignedUrl(testKey, 300) // 5 分钟
      
      // 删除测试文件
      await this.deleteFile(testKey)

      if (!presignedResult.success) {
        return {
          status: 'degraded',
          details: {
            error: 'Presigned URL test failed',
            presignedError: presignedResult.error,
            upload: 'ok',
          },
        }
      }

      return {
        status: 'healthy',
        details: {
          bucket: this.config.bucketName,
          endpoint: this.config.endpoint,
          upload: 'ok',
          presigned: 'ok',
          delete: 'ok',
        },
      }
    } catch (error) {
      logger.error('R2 health check failed', {
        error: error instanceof Error ? error.message : 'Unknown error',
      })

      return {
        status: 'unhealthy',
        details: {
          error: error instanceof Error ? error.message : 'Unknown error',
        },
      }
    }
  }
}

// 单例实例
export const r2Client = new R2Client()

// 帮助函数
export function generateAssetKey(jobId: string, type: 'avatar' | 'header', format: string = 'png'): string {
  const timestamp = Date.now()
  return `assets/${jobId}/${type}-${timestamp}.${format}`
}

export function isR2Enabled(): boolean {
  return featureFlags.ASSET_STORE === 'R2'
}