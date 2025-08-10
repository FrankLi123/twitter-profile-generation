import { Asset, CreateAssetRequest, AssetResponse, AssetListResponse, DeleteAssetResponse, AssetStats, AssetUrlInfo } from '@/types/asset'
import { featureFlags } from './env'
import logger from './logger'
import { performanceMonitor } from './performance-monitor'

// 使用 global 对象来持久化内存存储，防止 Next.js 热重载清空数据
declare global {
  var __assetStoreInstance: Map<string, Asset> | undefined
}

/**
 * Asset 存储服务 - 内存实现
 * S3 阶段使用内存存储，后续可替换为数据库
 */
class AssetStore {
  private assets: Map<string, Asset>
  
  constructor() {
    // 在开发模式下使用 global 对象持久化数据
    if (process.env.NODE_ENV === 'development') {
      if (!global.__assetStoreInstance) {
        global.__assetStoreInstance = new Map<string, Asset>()
        logger.info('Asset store initialized (development mode)', {
          type: 'asset_store_init',
          mode: 'global_persistence'
        })
      }
      this.assets = global.__assetStoreInstance
    } else {
      this.assets = new Map<string, Asset>()
      logger.info('Asset store initialized (production mode)', {
        type: 'asset_store_init',
        mode: 'local_instance'
      })
    }
  }

  /**
   * 创建新的 Asset
   */
  async create(request: CreateAssetRequest): Promise<AssetResponse> {
    const startTime = Date.now()
    
    try {
      const assetId = this.generateAssetId()
      const now = Date.now()
      const expiresInSeconds = request.expires_in_seconds || 24 * 60 * 60 // 默认 24 小时
      
      const asset: Asset = {
        id: assetId,
        job_id: request.job_id,
        type: request.type,
        url: request.url,
        content: request.content,
        key: request.key,
        expires_at: now + expiresInSeconds * 1000,
        created_at: now,
        metadata: request.metadata,
      }

      this.assets.set(assetId, asset)

      logger.info('Asset created', {
        asset_id: assetId,
        job_id: request.job_id,
        type: request.type,
        expires_at: asset.expires_at,
      })

      performanceMonitor.record('asset_create', Date.now() - startTime, true, {
        asset_type: request.type,
        storage_provider: featureFlags.ASSET_STORE,
      })

      return {
        success: true,
        asset,
      }
    } catch (error) {
      logger.error('Failed to create asset', {
        error: error instanceof Error ? error.message : 'Unknown error',
        job_id: request.job_id,
        type: request.type,
      })

      performanceMonitor.record('asset_create', Date.now() - startTime, false, {
        asset_type: request.type,
        error_message: error instanceof Error ? error.message : 'Unknown error',
      })

      return {
        success: false,
        error: {
          code: 'ASSET_CREATE_FAILED',
          message: error instanceof Error ? error.message : 'Failed to create asset',
        },
      }
    }
  }

  /**
   * 根据 ID 获取 Asset
   */
  async getById(id: string): Promise<AssetResponse> {
    const startTime = Date.now()
    
    try {
      const asset = this.assets.get(id)
      
      if (!asset) {
        performanceMonitor.record('asset_get', Date.now() - startTime, false, {
          error_type: 'not_found',
        })
        
        return {
          success: false,
          error: {
            code: 'ASSET_NOT_FOUND',
            message: `Asset ${id} not found`,
          },
        }
      }

      // 检查软删除
      if (asset.deleted_at) {
        performanceMonitor.record('asset_get', Date.now() - startTime, false, {
          error_type: 'deleted',
        })
        
        return {
          success: false,
          error: {
            code: 'ASSET_DELETED',
            message: `Asset ${id} has been deleted`,
          },
        }
      }

      performanceMonitor.record('asset_get', Date.now() - startTime, true, {
        asset_type: asset.type,
        is_expired: this.isExpired(asset),
      })

      return {
        success: true,
        asset,
      }
    } catch (error) {
      logger.error('Failed to get asset', {
        asset_id: id,
        error: error instanceof Error ? error.message : 'Unknown error',
      })

      performanceMonitor.record('asset_get', Date.now() - startTime, false, {
        error_message: error instanceof Error ? error.message : 'Unknown error',
      })

      return {
        success: false,
        error: {
          code: 'ASSET_GET_FAILED',
          message: error instanceof Error ? error.message : 'Failed to get asset',
        },
      }
    }
  }

  /**
   * 根据 Job ID 获取所有 Assets
   */
  async getByJobId(jobId: string): Promise<AssetListResponse> {
    const startTime = Date.now()
    
    try {
      const assets = Array.from(this.assets.values())
        .filter(asset => asset.job_id === jobId && !asset.deleted_at)
        .sort((a, b) => a.created_at - b.created_at)

      performanceMonitor.record('asset_list_by_job', Date.now() - startTime, true, {
        job_id: jobId,
        asset_count: assets.length,
      })

      return {
        success: true,
        assets,
      }
    } catch (error) {
      logger.error('Failed to get assets by job ID', {
        job_id: jobId,
        error: error instanceof Error ? error.message : 'Unknown error',
      })

      performanceMonitor.record('asset_list_by_job', Date.now() - startTime, false, {
        job_id: jobId,
        error_message: error instanceof Error ? error.message : 'Unknown error',
      })

      return {
        success: false,
        error: {
          code: 'ASSET_LIST_FAILED',
          message: error instanceof Error ? error.message : 'Failed to get assets',
        },
      }
    }
  }

  /**
   * 软删除 Asset
   */
  async softDelete(id: string): Promise<DeleteAssetResponse> {
    const startTime = Date.now()
    
    try {
      const asset = this.assets.get(id)
      
      if (!asset) {
        return {
          success: false,
          error: {
            code: 'ASSET_NOT_FOUND',
            message: `Asset ${id} not found`,
          },
        }
      }

      if (asset.deleted_at) {
        return {
          success: true,
          deleted_count: 0, // 已经删除
        }
      }

      // 执行软删除
      asset.deleted_at = Date.now()
      this.assets.set(id, asset)

      logger.info('Asset soft deleted', {
        asset_id: id,
        job_id: asset.job_id,
        type: asset.type,
      })

      performanceMonitor.record('asset_delete', Date.now() - startTime, true, {
        asset_type: asset.type,
        deletion_type: 'soft',
      })

      return {
        success: true,
        deleted_count: 1,
      }
    } catch (error) {
      logger.error('Failed to soft delete asset', {
        asset_id: id,
        error: error instanceof Error ? error.message : 'Unknown error',
      })

      performanceMonitor.record('asset_delete', Date.now() - startTime, false, {
        deletion_type: 'soft',
        error_message: error instanceof Error ? error.message : 'Unknown error',
      })

      return {
        success: false,
        error: {
          code: 'ASSET_DELETE_FAILED',
          message: error instanceof Error ? error.message : 'Failed to delete asset',
        },
      }
    }
  }

  /**
   * 根据 Job ID 软删除所有 Assets
   */
  async softDeleteByJobId(jobId: string): Promise<DeleteAssetResponse> {
    const startTime = Date.now()
    
    try {
      const assets = Array.from(this.assets.values())
        .filter(asset => asset.job_id === jobId && !asset.deleted_at)

      let deletedCount = 0
      const now = Date.now()

      for (const asset of assets) {
        asset.deleted_at = now
        this.assets.set(asset.id, asset)
        deletedCount++
      }

      logger.info('Assets soft deleted by job ID', {
        job_id: jobId,
        deleted_count: deletedCount,
      })

      performanceMonitor.record('asset_delete_batch', Date.now() - startTime, true, {
        job_id: jobId,
        deleted_count: deletedCount,
        deletion_type: 'soft',
      })

      return {
        success: true,
        deleted_count: deletedCount,
      }
    } catch (error) {
      logger.error('Failed to soft delete assets by job ID', {
        job_id: jobId,
        error: error instanceof Error ? error.message : 'Unknown error',
      })

      performanceMonitor.record('asset_delete_batch', Date.now() - startTime, false, {
        job_id: jobId,
        deletion_type: 'soft',
        error_message: error instanceof Error ? error.message : 'Unknown error',
      })

      return {
        success: false,
        error: {
          code: 'ASSET_DELETE_BATCH_FAILED',
          message: error instanceof Error ? error.message : 'Failed to delete assets',
        },
      }
    }
  }

  /**
   * 清理过期的 Assets
   */
  async cleanup(olderThanMs: number = 7 * 24 * 60 * 60 * 1000): Promise<number> {
    const startTime = Date.now()
    const cutoffTime = Date.now() - olderThanMs
    const toDelete: string[] = []
    
    for (const [id, asset] of Array.from(this.assets.entries())) {
      // 删除超过 cutoffTime 的已删除资产或已过期资产
      if (
        (asset.deleted_at && asset.deleted_at < cutoffTime) ||
        (asset.expires_at < cutoffTime)
      ) {
        toDelete.push(id)
      }
    }

    for (const id of toDelete) {
      this.assets.delete(id)
    }

    performanceMonitor.record('asset_cleanup', Date.now() - startTime, true, {
      cleaned_count: toDelete.length,
      cutoff_hours: olderThanMs / (60 * 60 * 1000),
    })

    logger.info('Asset cleanup completed', {
      cleaned_count: toDelete.length,
      remaining_count: this.assets.size,
      cutoff_time: cutoffTime,
    })

    return toDelete.length
  }

  /**
   * 获取 Asset 统计信息
   */
  async getStats(): Promise<AssetStats> {
    const assets = Array.from(this.assets.values())
    const now = Date.now()
    
    const activeAssets = assets.filter(asset => !asset.deleted_at && asset.expires_at > now)
    const expiredAssets = assets.filter(asset => !asset.deleted_at && asset.expires_at <= now)
    const deletedAssets = assets.filter(asset => asset.deleted_at)
    
    const totalSizeBytes = assets.reduce((sum, asset) => {
      return sum + (asset.metadata?.size_bytes || 0)
    }, 0)

    const oldestAsset = assets.reduce((oldest, asset) => {
      return !oldest || asset.created_at < oldest.created_at ? asset : oldest
    }, null as Asset | null)

    const oldestAssetAgeHours = oldestAsset 
      ? (now - oldestAsset.created_at) / (60 * 60 * 1000)
      : 0

    return {
      total_count: assets.length,
      active_count: activeAssets.length,
      expired_count: expiredAssets.length,
      deleted_count: deletedAssets.length,
      total_size_bytes: totalSizeBytes,
      oldest_asset_age_hours: oldestAssetAgeHours,
    }
  }

  /**
   * 检查 Asset 是否过期
   */
  isExpired(asset: Asset): boolean {
    return asset.expires_at <= Date.now()
  }

  /**
   * 分析 Asset URL 信息
   */
  analyzeAssetUrl(asset: Asset): AssetUrlInfo {
    const now = Date.now()
    const expiresInMs = asset.expires_at - now
    const expiresInHours = Math.max(0, expiresInMs / (60 * 60 * 1000))
    
    return {
      is_expired: asset.expires_at <= now,
      expires_in_hours: expiresInHours,
      is_r2_url: asset.url.includes('r2') || !!asset.key,
      is_presigned: asset.url.includes('X-Amz-Signature') || asset.url.includes('Signature='),
    }
  }

  /**
   * 生成唯一的 Asset ID
   */
  private generateAssetId(): string {
    const timestamp = Date.now()
    const random = Math.random().toString(36).substring(2, 8)
    return `asset_${timestamp}_${random}`
  }
}

// 单例实例
export const assetStore = new AssetStore()

// 帮助函数
export function isAssetExpired(asset: Asset): boolean {
  return asset.expires_at <= Date.now()
}

export function getAssetTimeToLive(asset: Asset): number {
  return Math.max(0, asset.expires_at - Date.now())
}

export function formatAssetSize(bytes: number): string {
  if (bytes === 0) return '0 B'
  const k = 1024
  const sizes = ['B', 'KB', 'MB', 'GB']
  const i = Math.floor(Math.log(bytes) / Math.log(k))
  return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i]
}