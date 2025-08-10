/**
 * Fal.ai 客户端配置
 * 提供统一的 AI 图像生成服务接口
 */

import * as fal from '@fal-ai/serverless-client'
import { env, featureFlags } from './env'
import logger from './logger'

// 配置 Fal.ai 客户端
if (env.FAL_KEY && !featureFlags.FAKE_PROVIDER) {
  fal.config({
    credentials: env.FAL_KEY,
  })
}

// 支持的模型列表（按质量和成本排序）
export const FAL_MODELS = {
  // 快速模型（免费层）
  FLUX_SCHNELL: 'fal-ai/flux/schnell',
  // 标准模型（付费层）
  FLUX_DEV: 'fal-ai/flux/dev',
  FLUX_PRO: 'fal-ai/flux-pro',
  // 备用模型
  SDXL: 'fal-ai/stable-diffusion-xl',
  SD3: 'fal-ai/stable-diffusion-v3-medium',
} as const

export type FalModel = typeof FAL_MODELS[keyof typeof FAL_MODELS]

// 生成请求参数
export interface GenerationRequest {
  prompt: string
  negative_prompt?: string
  width?: number
  height?: number
  num_inference_steps?: number
  guidance_scale?: number
  seed?: number
  model?: FalModel
  safety_tolerance?: number
}

// 生成响应
export interface GenerationResponse {
  images: Array<{
    url: string
    width: number
    height: number
    file_name?: string
    file_size?: number
  }>
  timings?: {
    inference: number
  }
  seed?: number
  has_nsfw_concepts?: boolean[]
  prompt?: string
}

// 错误类型
export class FalGenerationError extends Error {
  constructor(
    message: string,
    public code: string,
    public details?: any
  ) {
    super(message)
    this.name = 'FalGenerationError'
  }
}

/**
 * 调用 Fal.ai 生成图像
 */
export async function generateWithFal(
  request: GenerationRequest,
  options: {
    timeout?: number
    retries?: number
  } = {}
): Promise<GenerationResponse> {
  const startTime = Date.now()
  const requestId = Math.random().toString(36).substring(7)
  
  logger.info('Starting Fal.ai generation', {
    type: 'fal_generation',
    requestId,
    model: request.model,
    prompt_length: request.prompt.length,
    dimensions: `${request.width}x${request.height}`,
  })

  // 如果是假数据模式
  if (featureFlags.FAKE_PROVIDER) {
    return generateFakeResponse(request, requestId)
  }

  if (!env.FAL_KEY) {
    throw new FalGenerationError(
      'Fal.ai API key not configured',
      'MISSING_API_KEY'
    )
  }

  const timeout = options.timeout || 30000 // 30秒超时
  const retries = options.retries || 1

  let lastError: Error | null = null

  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      logger.debug(`Fal.ai generation attempt ${attempt + 1}`, {
        requestId,
        attempt: attempt + 1,
        maxRetries: retries + 1,
      })

      const result = await Promise.race([
        fal.subscribe(request.model || FAL_MODELS.FLUX_SCHNELL, {
          input: {
            prompt: request.prompt,
            negative_prompt: request.negative_prompt || getDefaultNegativePrompt(),
            image_size: request.width && request.height ? 
              `${request.width}x${request.height}` : '512x512',
            num_inference_steps: request.num_inference_steps || 4,
            guidance_scale: request.guidance_scale || 3.5,
            seed: request.seed,
            safety_tolerance: request.safety_tolerance || 2,
          }
        }),
        new Promise((_, reject) => 
          setTimeout(() => reject(new Error('Timeout')), timeout)
        )
      ]) as GenerationResponse

      const duration = Date.now() - startTime

      logger.info('Fal.ai generation completed', {
        type: 'fal_generation_success',
        requestId,
        duration,
        attempt: attempt + 1,
        imageCount: result.images?.length || 0,
        seed: result.seed,
        hasNsfw: result.has_nsfw_concepts?.some(Boolean),
      })

      return result

    } catch (error) {
      lastError = error as Error
      const duration = Date.now() - startTime

      logger.warn('Fal.ai generation attempt failed', {
        type: 'fal_generation_error',
        requestId,
        attempt: attempt + 1,
        maxRetries: retries + 1,
        duration,
        error: lastError.message,
      })

      // 如果是最后一次尝试，抛出错误
      if (attempt === retries) {
        break
      }

      // 等待一段时间再重试
      await new Promise(resolve => setTimeout(resolve, 1000 * (attempt + 1)))
    }
  }

  // 所有重试都失败了
  const totalDuration = Date.now() - startTime

  logger.error('Fal.ai generation failed after all retries', {
    type: 'fal_generation_failure',
    requestId,
    totalDuration,
    attempts: retries + 1,
    finalError: lastError?.message,
  })

  throw new FalGenerationError(
    `Generation failed after ${retries + 1} attempts: ${lastError?.message}`,
    'GENERATION_FAILED',
    { attempts: retries + 1, lastError }
  )
}

/**
 * 生成假数据响应（开发/测试用）
 */
async function generateFakeResponse(
  request: GenerationRequest,
  requestId: string
): Promise<GenerationResponse> {
  // 模拟生成延迟
  const delay = Math.random() * 2000 + 1000 // 1-3秒
  await new Promise(resolve => setTimeout(resolve, delay))

  const width = request.width || 512
  const height = request.height || 512

  logger.info('Generated fake response', {
    type: 'fake_generation',
    requestId,
    duration: delay,
    prompt_length: request.prompt.length,
  })

  return {
    images: [{
      url: `https://picsum.photos/${width}/${height}?random=${requestId}`,
      width,
      height,
      file_name: `generated_${requestId}.png`,
      file_size: Math.floor(Math.random() * 1000000 + 500000), // 0.5-1.5MB
    }],
    timings: {
      inference: delay,
    },
    seed: request.seed || Math.floor(Math.random() * 1000000),
    has_nsfw_concepts: [false],
    prompt: request.prompt,
  }
}

/**
 * 获取默认负向提示词
 */
function getDefaultNegativePrompt(): string {
  return [
    'blurry', 'low quality', 'distorted', 'deformed',
    'watermark', 'signature', 'logo', 'text', 'words',
    'bad anatomy', 'bad hands', 'missing fingers',
    'extra limbs', 'mutated', 'disfigured',
    'ugly', 'gross proportions', 'malformed',
    'out of frame', 'cropped', 'worst quality',
    'low contrast', 'underexposed', 'overexposed'
  ].join(', ')
}

/**
 * 根据用户层级选择合适的模型
 */
export function selectModelForUser(userTier: 'free' | 'starter' | 'premium' = 'free'): FalModel {
  switch (userTier) {
    case 'free':
      return FAL_MODELS.FLUX_SCHNELL
    case 'starter':
      return FAL_MODELS.FLUX_DEV
    case 'premium':
      return FAL_MODELS.FLUX_PRO
    default:
      return FAL_MODELS.FLUX_SCHNELL
  }
}

/**
 * 估算生成成本（美分）
 */
export function estimateGenerationCost(
  model: FalModel,
  width: number = 512,
  height: number = 512
): number {
  const pixels = width * height
  const megapixels = pixels / (1024 * 1024)

  // 基于模型的基础成本（美分）
  const baseCosts: Record<FalModel, number> = {
    [FAL_MODELS.FLUX_SCHNELL]: 0.3,
    [FAL_MODELS.FLUX_DEV]: 2.5,
    [FAL_MODELS.FLUX_PRO]: 5.0,
    [FAL_MODELS.SDXL]: 1.0,
    [FAL_MODELS.SD3]: 3.0,
  }

  const baseCost = baseCosts[model] || 1.0
  
  // 按像素数量调整成本
  return Math.round(baseCost * Math.max(megapixels, 0.25) * 100) / 100
}