/**
 * 生成相关的类型定义
 */

export interface StyleOption {
  slug: string
  name: string
  description: string
}

export interface PaletteOption {
  slug: string
  name: string
  colors: string[]
  description: string
}

export interface GenerationRequest {
  style: string
  palette: string
  with_photo?: boolean
  user_prompt?: string
  additional_keywords?: string[]
}

export interface GenerationResult {
  success: boolean
  data?: {
    avatar_url: string
    header_url: string
    metadata: {
      request_id: string
      style: string
      palette: string
      generation_time_ms: number
      model_used: string
      storage_provider?: string // S3 阶段新增
      naming_enabled?: boolean // S4 阶段新增
      naming_success?: boolean // S4 阶段新增
    }
    assets?: Array<{
      id: string
      type: 'avatar' | 'header' | 'name' | 'bio' // S4 阶段扩展
      url: string
      content?: string // S4 阶段新增：文本内容
      expires_at: number
      metadata?: Record<string, any>
    }> // S3 阶段新增
  }
  error?: {
    code: string
    message: string
  }
  stage: string
  service_status?: string
}

export interface GenerationService {
  service_status: 'healthy' | 'degraded' | 'unhealthy'
  message: string
  stage: string
  capabilities: {
    direct_generation: boolean
    job_system: boolean
    async_processing: boolean
  }
  available_options: {
    styles: StyleOption[]
    palettes: PaletteOption[]
  }
  checks: {
    fake_provider: boolean
    fal_direct: boolean
    prompt_system: boolean
  }
}