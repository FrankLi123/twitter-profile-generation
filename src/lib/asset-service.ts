import { Asset, CreateAssetRequest, AssetResponse, AssetListResponse, DeleteAssetResponse, PresignedUrlResponse } from '@/types/asset'
import { r2Client, generateAssetKey, isR2Enabled } from './r2-client'
import { assetStore } from './asset-store'
import { featureFlags } from './env'
import logger from './logger'
import { performanceMonitor } from './performance-monitor'
import { withRetry } from './error-handler'

/**
 * 资产管理服务
 * 统一处理文件上传、URL 生成、存储管理
 */
class AssetService {
  
  /**
   * 存储文本资产（name/bio）
   */
  async storeTextAsset(
    jobId: string,
    type: 'name' | 'bio',
    content: string,
    metadata: Record<string, any> = {}
  ): Promise<AssetResponse> {
    const startTime = Date.now()
    const operationName = 'store_text_asset'
    
    try {
      // 验证内容长度
      const maxLength = type === 'name' ? 20 : 70
      if (content.length > maxLength) {
        return {
          success: false,
          error: {
            code: 'CONTENT_TOO_LONG',
            message: `${type} content exceeds maximum length of ${maxLength} characters`
          }
        }
      }

      // 创建文本资产
      const assetRequest: CreateAssetRequest = {
        job_id: jobId,
        type,
        url: '', // 文本资产不需要 URL
        content,
        expires_in_seconds: 24 * 60 * 60, // 24 小时
        metadata: {
          ...metadata,
          content_type: 'text/plain',
          text_length: content.length,
          storage_provider: 'local',
        },
      }
      
      const result = await assetStore.create(assetRequest)
      
      performanceMonitor.record(operationName, Date.now() - startTime, result.success, {
        job_id: jobId,
        asset_type: type,
        content_length: content.length,
      })
      
      logger.info('Text asset stored', {
        type: 'text_asset_stored',
        job_id: jobId,
        asset_type: type,
        content_length: content.length,
        asset_id: result.asset?.id
      })
      
      return result

    } catch (error) {
      performanceMonitor.record(operationName, Date.now() - startTime, false, {
        job_id: jobId,
        asset_type: type,
        error: error instanceof Error ? error.message : String(error),
      })
      
      logger.error('Failed to store text asset', {
        type: 'text_asset_error',
        job_id: jobId,
        asset_type: type,
        error: error instanceof Error ? error.message : String(error),
      })

      return {
        success: false,
        error: {
          code: 'STORAGE_FAILED',
          message: error instanceof Error ? error.message : 'Failed to store text asset'
        }
      }
    }
  }

  /**
   * 从 Fal.ai 生成的 URL 下载图片并存储到 R2
   */
  async storeGeneratedImage(
    jobId: string,
    type: 'avatar' | 'header',
    imageUrl: string,
    metadata: Record<string, any> = {}
  ): Promise<AssetResponse> {
    const startTime = Date.now()
    const operationName = 'store_generated_image'
    
    try {
      if (!isR2Enabled()) {
        // 如果 R2 未启用，直接创建 Asset 记录（使用原始 URL）
        const assetRequest: CreateAssetRequest = {
          job_id: jobId,
          type,
          url: imageUrl,
          expires_in_seconds: 24 * 60 * 60, // 24 小时
          metadata: {
            ...metadata,
            original_url: imageUrl,
            storage_provider: 'external',
          },
        }
        
        const result = await assetStore.create(assetRequest)
        
        performanceMonitor.record(operationName, Date.now() - startTime, result.success, {
          job_id: jobId,
          asset_type: type,
          storage_provider: 'external',
        })
        
        return result
      }

      // R2 启用时，下载并上传到 R2
      const downloadResult = await this.downloadImage(imageUrl)
      if (!downloadResult.success) {
        performanceMonitor.record(operationName, Date.now() - startTime, false, {
          job_id: jobId,
          asset_type: type,
          error_step: 'download',
          error_code: downloadResult.error?.code,
        })
        
        return {
          success: false,
          error: downloadResult.error,
        }
      }

      // 生成 R2 存储键
      const r2Key = generateAssetKey(jobId, type, 'png')
      
      // 上传到 R2
      const uploadResult = await r2Client.uploadFile(
        r2Key,
        downloadResult.buffer!,
        downloadResult.contentType || 'image/png',
        {
          job_id: jobId,
          asset_type: type,
          original_url: imageUrl,
          ...metadata,
        }
      )

      if (!uploadResult.success) {
        performanceMonitor.record(operationName, Date.now() - startTime, false, {
          job_id: jobId,
          asset_type: type,
          error_step: 'upload',
          error_code: uploadResult.error?.code,
        })
        
        return {
          success: false,
          error: uploadResult.error,
        }
      }

      // 生成预签名 URL
      const presignedResult = await r2Client.generatePresignedUrl(r2Key, 48 * 60 * 60) // 48 小时
      
      if (!presignedResult.success) {
        performanceMonitor.record(operationName, Date.now() - startTime, false, {
          job_id: jobId,
          asset_type: type,
          error_step: 'presigned_url',
          error_code: presignedResult.error?.code,
        })
        
        return {
          success: false,
          error: presignedResult.error,
        }
      }

      // 创建 Asset 记录
      const assetRequest: CreateAssetRequest = {
        job_id: jobId,
        type,
        url: presignedResult.url!,
        key: r2Key,
        expires_in_seconds: 48 * 60 * 60, // 48 小时
        metadata: {
          ...metadata,
          original_url: imageUrl,
          r2_key: r2Key,
          content_type: downloadResult.contentType,
          size_bytes: downloadResult.buffer!.length,
          storage_provider: 'R2',
        },
      }

      const result = await assetStore.create(assetRequest)
      
      performanceMonitor.record(operationName, Date.now() - startTime, result.success, {
        job_id: jobId,
        asset_type: type,
        storage_provider: 'R2',
        file_size_bytes: downloadResult.buffer!.length,
      })

      logger.info('Generated image stored successfully', {
        job_id: jobId,
        asset_type: type,
        r2_key: r2Key,
        file_size: downloadResult.buffer!.length,
        asset_id: result.asset?.id,
      })

      return result
      
    } catch (error) {
      logger.error('Failed to store generated image', {
        job_id: jobId,
        asset_type: type,
        image_url: imageUrl,
        error: error instanceof Error ? error.message : 'Unknown error',
      })

      performanceMonitor.record(operationName, Date.now() - startTime, false, {
        job_id: jobId,
        asset_type: type,
        error_message: error instanceof Error ? error.message : 'Unknown error',
      })

      return {
        success: false,
        error: {
          code: 'STORE_IMAGE_FAILED',
          message: error instanceof Error ? error.message : 'Failed to store generated image',
        },
      }
    }
  }

  /**
   * 获取 Job 的所有资产
   */
  async getJobAssets(jobId: string): Promise<AssetListResponse> {
    return await assetStore.getByJobId(jobId)
  }

  /**
   * 获取单个资产
   */
  async getAsset(assetId: string): Promise<AssetResponse> {
    return await assetStore.getById(assetId)
  }

  /**
   * 为资产生成新的预签名 URL（续期）
   */
  async refreshAssetUrl(assetId: string, expiresInSeconds: number = 24 * 60 * 60): Promise<PresignedUrlResponse> {
    const startTime = Date.now()
    
    try {
      const assetResult = await assetStore.getById(assetId)
      if (!assetResult.success || !assetResult.asset) {
        return {
          success: false,
          error: assetResult.error,
        }
      }

      const asset = assetResult.asset
      
      // 如果不是 R2 存储或没有 key，返回当前 URL
      if (!asset.key || !isR2Enabled()) {
        performanceMonitor.record('asset_refresh_url', Date.now() - startTime, true, {
          asset_id: assetId,
          storage_provider: 'external',
          action: 'return_existing',
        })
        
        return {
          success: true,
          url: asset.url,
          expires_at: asset.expires_at,
        }
      }

      // 生成新的预签名 URL
      const presignedResult = await r2Client.generatePresignedUrl(asset.key, expiresInSeconds)
      
      if (!presignedResult.success) {
        performanceMonitor.record('asset_refresh_url', Date.now() - startTime, false, {
          asset_id: assetId,
          error_code: presignedResult.error?.code,
        })
        
        return presignedResult
      }

      // 更新 Asset 记录（注意：在生产环境中应该更新数据库）
      asset.url = presignedResult.url!
      asset.expires_at = presignedResult.expiresAt!
      
      performanceMonitor.record('asset_refresh_url', Date.now() - startTime, true, {
        asset_id: assetId,
        storage_provider: 'R2',
        new_expires_in_seconds: expiresInSeconds,
      })

      logger.info('Asset URL refreshed', {
        asset_id: assetId,
        job_id: asset.job_id,
        expires_at: presignedResult.expiresAt,
      })

      return presignedResult
      
    } catch (error) {
      logger.error('Failed to refresh asset URL', {
        asset_id: assetId,
        error: error instanceof Error ? error.message : 'Unknown error',
      })

      performanceMonitor.record('asset_refresh_url', Date.now() - startTime, false, {
        asset_id: assetId,
        error_message: error instanceof Error ? error.message : 'Unknown error',
      })

      return {
        success: false,
        error: {
          code: 'REFRESH_URL_FAILED',
          message: error instanceof Error ? error.message : 'Failed to refresh asset URL',
        },
      }
    }
  }

  /**
   * 删除 Job 的所有资产
   */
  async deleteJobAssets(jobId: string): Promise<DeleteAssetResponse> {
    const startTime = Date.now()
    
    try {
      // 获取所有资产
      const assetsResult = await assetStore.getByJobId(jobId)
      if (!assetsResult.success) {
        return {
          success: false,
          error: assetsResult.error,
        }
      }

      const assets = assetsResult.assets || []
      
      // 如果启用了 R2，同时删除 R2 中的文件
      if (isR2Enabled()) {
        for (const asset of assets) {
          if (asset.key) {
            try {
              await r2Client.deleteFile(asset.key)
              logger.info('R2 file deleted', {
                asset_id: asset.id,
                r2_key: asset.key,
              })
            } catch (error) {
              logger.warn('Failed to delete R2 file', {
                asset_id: asset.id,
                r2_key: asset.key,
                error: error instanceof Error ? error.message : 'Unknown error',
              })
            }
          }
        }
      }

      // 软删除所有资产记录
      const deleteResult = await assetStore.softDeleteByJobId(jobId)
      
      performanceMonitor.record('asset_delete_job', Date.now() - startTime, deleteResult.success, {
        job_id: jobId,
        asset_count: assets.length,
        storage_provider: isR2Enabled() ? 'R2' : 'external',
      })

      return deleteResult
      
    } catch (error) {
      logger.error('Failed to delete job assets', {
        job_id: jobId,
        error: error instanceof Error ? error.message : 'Unknown error',
      })

      performanceMonitor.record('asset_delete_job', Date.now() - startTime, false, {
        job_id: jobId,
        error_message: error instanceof Error ? error.message : 'Unknown error',
      })

      return {
        success: false,
        error: {
          code: 'DELETE_JOB_ASSETS_FAILED',
          message: error instanceof Error ? error.message : 'Failed to delete job assets',
        },
      }
    }
  }

  /**
   * 从 URL 下载图片
   */
  private async downloadImage(url: string): Promise<{
    success: boolean
    buffer?: Buffer
    contentType?: string
    error?: { code: string; message: string }
  }> {
    return await withRetry(
      async () => {
        // 增加超时控制
        const controller = new AbortController()
        const timeoutId = setTimeout(() => controller.abort(), 15000) // 15秒超时

        try {
          const response = await fetch(url, {
            method: 'GET',
            headers: {
              'User-Agent': 'TwitterProfile/1.0',
              'Accept': 'image/*',
              'Cache-Control': 'no-cache',
            },
            signal: controller.signal,
          })

          clearTimeout(timeoutId)

          if (!response.ok) {
            throw new Error(`HTTP ${response.status}: ${response.statusText}`)
          }

          const contentType = response.headers.get('Content-Type') || 'image/png'
          const buffer = Buffer.from(await response.arrayBuffer())

          // 验证文件大小（最大 10MB）
          if (buffer.length > 10 * 1024 * 1024) {
            throw new Error('File size exceeds 10MB limit')
          }

          // 基本的图片格式验证
          if (!contentType.startsWith('image/')) {
            throw new Error(`Invalid content type: ${contentType}`)
          }

          logger.info('Image downloaded successfully', {
            url,
            content_type: contentType,
            size_bytes: buffer.length
          })

          return {
            success: true,
            buffer,
            contentType,
          }
        } catch (error) {
          clearTimeout(timeoutId)
          throw error
        }
      },
      {
        maxAttempts: 5, // 增加重试次数
        baseDelay: 2000, // 增加延迟
        maxDelay: 10000,
      },
      {
        operationName: 'download_image',
      }
    )
  }

  /**
   * 清理过期资产
   */
  async cleanupExpiredAssets(): Promise<{ cleaned_count: number; error?: string }> {
    try {
      const cleanedCount = await assetStore.cleanup()
      logger.info('Asset cleanup completed', { cleaned_count: cleanedCount })
      return { cleaned_count: cleanedCount }
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'Unknown error'
      logger.error('Asset cleanup failed', { error: errorMessage })
      return { cleaned_count: 0, error: errorMessage }
    }
  }

  /**
   * 获取资产统计信息
   */
  async getAssetStats() {
    return await assetStore.getStats()
  }

  /**
   * 检查资产服务健康状况
   */
  async checkHealth(): Promise<{
    status: 'healthy' | 'degraded' | 'unhealthy'
    details: Record<string, any>
  }> {
    try {
      const stats = await this.getAssetStats()
      
      // 检查 R2 健康状况（如果启用）
      let r2Health = null
      if (isR2Enabled()) {
        r2Health = await r2Client.checkHealth()
      }

      const status = r2Health?.status === 'unhealthy' ? 'degraded' : 'healthy'

      return {
        status,
        details: {
          storage_provider: featureFlags.ASSET_STORE,
          r2_enabled: isR2Enabled(),
          asset_stats: stats,
          r2_health: r2Health,
        },
      }
    } catch (error) {
      logger.error('Asset service health check failed', {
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
export const assetService = new AssetService()

// 帮助函数
export function formatAssetUrl(asset: Asset): string {
  if (assetStore.isExpired(asset)) {
    return '' // 返回空字符串表示已过期
  }
  return asset.url
}

export function getAssetDownloadFilename(asset: Asset): string {
  const timestamp = new Date(asset.created_at).toISOString().split('T')[0]
  return `twitter-${asset.type}-${timestamp}.png`
}