export type AssetType = 'avatar' | 'header' | 'name' | 'bio'

export interface Asset {
  id: string
  job_id: string
  type: AssetType
  url: string
  content?: string // 文本内容，用于 name/bio 类型
  key?: string // R2 存储键，用于删除等操作
  expires_at: number // Unix timestamp
  deleted_at?: number // Unix timestamp，软删除
  created_at: number
  metadata?: {
    content_type?: string
    size_bytes?: number
    original_url?: string // 原始生成的 URL（用于备份）
    r2_key?: string // R2 存储键
    storage_provider?: string // 存储提供商
    generation_model?: string // 生成模型
    prompt?: string // 生成提示词
    dimensions?: string // 图片尺寸
    seed?: number // 生成种子
    // 文本资产相关的元数据
    text_length?: number // 文本长度
    locale?: string // 语言/地区
    generation_provider?: string // 文本生成提供商 (e.g., 'openai')
    generation_model_text?: string // 文本生成模型
    style_context?: string // 风格上下文
    palette_context?: string // 调色板上下文
  }
}

export interface CreateAssetRequest {
  job_id: string
  type: AssetType
  url: string
  content?: string // 文本内容，用于 name/bio 类型
  key?: string
  expires_in_seconds?: number // 过期时间（秒），默认 24*60*60
  metadata?: Asset['metadata']
}

export interface AssetResponse {
  success: boolean
  asset?: Asset
  error?: {
    code: string
    message: string
  }
}

export interface AssetListResponse {
  success: boolean
  assets?: Asset[]
  error?: {
    code: string
    message: string
  }
}

export interface DeleteAssetResponse {
  success: boolean
  deleted_count?: number
  error?: {
    code: string
    message: string
  }
}

export interface AssetStats {
  total_count: number
  active_count: number
  expired_count: number
  deleted_count: number
  total_size_bytes: number
  oldest_asset_age_hours: number
}

// 预签名 URL 请求和响应
export interface PresignedUrlRequest {
  asset_id: string
  expires_in_seconds?: number
}

export interface PresignedUrlResponse {
  success: boolean
  url?: string
  expires_at?: number
  error?: {
    code: string
    message: string
  }
}

// 资产存储配置
export interface AssetStorageConfig {
  provider: 'local' | 'R2'
  ttl_hours: number
  max_file_size_mb: number
  allowed_content_types: string[]
  cleanup_interval_hours: number
}

export const DEFAULT_ASSET_CONFIG: AssetStorageConfig = {
  provider: 'local',
  ttl_hours: 24,
  max_file_size_mb: 10,
  allowed_content_types: ['image/png', 'image/jpeg', 'image/webp', 'text/plain'],
  cleanup_interval_hours: 6,
}

// 帮助函数类型
export interface AssetUrlInfo {
  is_expired: boolean
  expires_in_hours: number
  is_r2_url: boolean
  is_presigned: boolean
}