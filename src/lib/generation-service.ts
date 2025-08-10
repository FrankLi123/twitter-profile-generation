/**
 * 图像生成服务
 * 统一的生成接口，支持多种提供商和模式
 */

import { generateWithFal, selectModelForUser, estimateGenerationCost, FalGenerationError } from './fal-client'
import { buildPrompt, getRecommendedParams, validatePromptOptions, type PromptOptions } from './prompts'
import { featureFlags } from './env'
import logger, { createRequestLogger } from './logger'
import { performanceMonitor } from './performance-monitor'
import { assetService } from './asset-service'
import { Asset } from '@/types/asset'

// 生成请求
export interface GenerationRequest {
  style: PromptOptions['style']
  palette: PromptOptions['palette']
  with_photo?: boolean
  user_prompt?: string
  additional_keywords?: string[]
  user_tier?: 'free' | 'starter' | 'premium'
  request_id?: string
}

// 生成结果
export interface GenerationResult {
  success: boolean
  avatar_url?: string
  header_url?: string
  assets?: Asset[] // S3 阶段新增：资产列表
  metadata: {
    request_id: string
    style: string
    palette: string
    model_used: string
    generation_time_ms: number
    estimated_cost_cents: number
    prompt_used: string
    seed?: number
    storage_provider?: string // S3 阶段新增：存储提供商
  }
  error?: {
    code: string
    message: string
    details?: any
  }
}

/**
 * 生成 Twitter 形象包（头像 + 横幅）
 * S3 版本：支持资产存储和预签名 URL
 */
export async function generateTwitterProfileWithAssets(
  request: GenerationRequest,
  jobId: string
): Promise<GenerationResult> {
  const startTime = Date.now()
  const requestId = request.request_id || `req_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`
  const reqLogger = createRequestLogger(requestId)
  const userTier = request.user_tier || 'free'

  reqLogger.info('Starting Twitter profile generation with assets', {
    job_id: jobId,
    style: request.style,
    palette: request.palette,
    with_photo: request.with_photo,
    user_tier: userTier,
    storage_enabled: featureFlags.ASSET_STORE === 'R2',
  })

  try {
    // 1. 验证输入参数
    const avatarOptions: PromptOptions = {
      style: request.style,
      palette: request.palette,
      type: 'avatar',
      with_photo: request.with_photo
    }

    const headerOptions: PromptOptions = {
      style: request.style,
      palette: request.palette,
      type: 'header',
      with_photo: false // 横幅不需要人物
    }

    validatePromptOptions(avatarOptions)
    validatePromptOptions(headerOptions)

    // 2. 选择模型
    const model = selectModelForUser(userTier)

    reqLogger.info('Selected generation model', {
      model,
      user_tier: userTier,
    })

    // 3. 构建提示词
    const avatarPrompt = buildPrompt(avatarOptions)
    const headerPrompt = buildPrompt(headerOptions)
    const avatarParams = getRecommendedParams(avatarOptions)
    const headerParams = getRecommendedParams(headerOptions)

    reqLogger.debug('Prompts and parameters prepared', {
      avatar_prompt_length: avatarPrompt.prompt.length,
      header_prompt_length: headerPrompt.prompt.length,
      avatar_dimensions: `${avatarParams.width}x${avatarParams.height}`,
      header_dimensions: `${headerParams.width}x${headerParams.height}`,
    })

    // 4. 并行生成头像和横幅
    const [avatarResult, headerResult] = await Promise.allSettled([
      generateWithFal({
        prompt: avatarPrompt.prompt,
        negative_prompt: avatarPrompt.negative_prompt,
        model,
        ...avatarParams,
      }, { timeout: 30000, retries: 1 }),

      generateWithFal({
        prompt: headerPrompt.prompt,
        negative_prompt: headerPrompt.negative_prompt,
        model,
        ...headerParams,
      }, { timeout: 30000, retries: 1 })
    ])

    // 5. 处理生成结果
    if (avatarResult.status === 'rejected') {
      throw new Error(`Avatar generation failed: ${avatarResult.reason}`)
    }

    if (headerResult.status === 'rejected') {
      throw new Error(`Header generation failed: ${headerResult.reason}`)
    }

    const originalAvatarUrl = avatarResult.value.images[0]?.url
    const originalHeaderUrl = headerResult.value.images[0]?.url

    if (!originalAvatarUrl || !originalHeaderUrl) {
      throw new Error('Generated images are missing URLs')
    }

    reqLogger.info('Images generated successfully', {
      avatar_url_length: originalAvatarUrl.length,
      header_url_length: originalHeaderUrl.length,
    })

    // 6. 存储资产到 R2（如果启用）
    let assets: Asset[] = []
    let finalAvatarUrl = originalAvatarUrl
    let finalHeaderUrl = originalHeaderUrl
    let storageProvider = 'external'

    if (featureFlags.ASSET_STORE === 'R2') {
      reqLogger.info('Storing assets to R2', { job_id: jobId })

      // 并行存储头像和横幅
      const [avatarAssetResult, headerAssetResult] = await Promise.allSettled([
        assetService.storeGeneratedImage(jobId, 'avatar', originalAvatarUrl, {
          generation_model: model,
          prompt: avatarPrompt.prompt,
          dimensions: `${avatarParams.width}x${avatarParams.height}`,
          seed: avatarResult.value.seed,
        }),

        assetService.storeGeneratedImage(jobId, 'header', originalHeaderUrl, {
          generation_model: model,
          prompt: headerPrompt.prompt,
          dimensions: `${headerParams.width}x${headerParams.height}`,
          seed: headerResult.value.seed,
        })
      ])

      // 处理资产存储结果
      if (avatarAssetResult.status === 'fulfilled' && avatarAssetResult.value.success) {
        assets.push(avatarAssetResult.value.asset!)
        finalAvatarUrl = avatarAssetResult.value.asset!.url
        storageProvider = 'R2'
      } else {
        reqLogger.warn('Avatar asset storage failed, using original URL', {
          error: avatarAssetResult.status === 'rejected' 
            ? avatarAssetResult.reason 
            : avatarAssetResult.value.error?.message
        })
      }

      if (headerAssetResult.status === 'fulfilled' && headerAssetResult.value.success) {
        assets.push(headerAssetResult.value.asset!)
        finalHeaderUrl = headerAssetResult.value.asset!.url
        storageProvider = 'R2'
      } else {
        reqLogger.warn('Header asset storage failed, using original URL', {
          error: headerAssetResult.status === 'rejected' 
            ? headerAssetResult.reason 
            : headerAssetResult.value.error?.message
        })
      }

      reqLogger.info('Asset storage completed', {
        stored_count: assets.length,
        storage_provider: storageProvider,
      })
    }

    // 7. 计算成本和准备结果
    const totalTime = Date.now() - startTime
    const estimatedCost = estimateGenerationCost(model, avatarParams.width, avatarParams.height) +
                         estimateGenerationCost(model, headerParams.width, headerParams.height)

    const result: GenerationResult = {
      success: true,
      avatar_url: finalAvatarUrl,
      header_url: finalHeaderUrl,
      assets: assets.length > 0 ? assets : undefined,
      metadata: {
        request_id: requestId,
        style: request.style,
        palette: request.palette,
        model_used: model,
        generation_time_ms: totalTime,
        estimated_cost_cents: estimatedCost,
        prompt_used: avatarPrompt.prompt,
        seed: avatarResult.value.seed,
        storage_provider: storageProvider,
      }
    }

    reqLogger.info('Twitter profile generation with assets completed successfully', {
      type: 'generation_success',
      total_time_ms: totalTime,
      estimated_cost_cents: estimatedCost,
      storage_provider: storageProvider,
      asset_count: assets.length,
    })

    // 记录性能指标
    performanceMonitor.record('twitter_profile_generation_with_assets', totalTime, true, {
      style: request.style,
      palette: request.palette,
      model: model,
      estimated_cost_cents: estimatedCost,
      storage_provider: storageProvider,
      asset_count: assets.length,
    })

    return result

  } catch (error) {
    const totalTime = Date.now() - startTime
    const errorMessage = error instanceof Error ? error.message : 'Unknown error'
    const errorCode = error instanceof FalGenerationError ? error.code : 'UNKNOWN_ERROR'

    reqLogger.error('Twitter profile generation with assets failed', {
      type: 'generation_error',
      total_time_ms: totalTime,
      error_code: errorCode,
      error_message: errorMessage,
    })

    // 记录性能指标
    performanceMonitor.record('twitter_profile_generation_with_assets', totalTime, false, {
      style: request.style,
      palette: request.palette,
      error_code: errorCode,
      error_message: errorMessage,
    })

    return {
      success: false,
      metadata: {
        request_id: requestId,
        style: request.style,
        palette: request.palette,
        model_used: '',
        generation_time_ms: totalTime,
        estimated_cost_cents: 0,
        prompt_used: '',
      },
      error: {
        code: errorCode,
        message: errorMessage,
        details: error instanceof FalGenerationError ? error.details : undefined
      }
    }
  }
}

/**
 * 生成 Twitter 形象包（头像 + 横幅）
 * 原版本：向后兼容
 */
export async function generateTwitterProfile(
  request: GenerationRequest
): Promise<GenerationResult> {
  const startTime = Date.now()
  const requestId = request.request_id || generateRequestId()
  const reqLogger = createRequestLogger(requestId)
  
  reqLogger.info('Starting Twitter profile generation', {
    type: 'generation_start',
    style: request.style,
    palette: request.palette,
    with_photo: request.with_photo,
    user_tier: request.user_tier,
  })

  try {
    // 1. 验证请求参数
    const avatarOptions: PromptOptions = {
      style: request.style,
      palette: request.palette,
      type: 'avatar',
      with_photo: request.with_photo,
      user_prompt: request.user_prompt,
      additional_keywords: request.additional_keywords,
    }

    const headerOptions: PromptOptions = {
      style: request.style,
      palette: request.palette,
      type: 'header',
      with_photo: false, // 横幅通常不包含人像
      user_prompt: request.user_prompt,
      additional_keywords: request.additional_keywords,
    }

    // 验证参数
    const avatarValidation = validatePromptOptions(avatarOptions)
    const headerValidation = validatePromptOptions(headerOptions)

    if (!avatarValidation.valid || !headerValidation.valid) {
      const errors = [...avatarValidation.errors, ...headerValidation.errors]
      throw new Error(`Invalid parameters: ${errors.join(', ')}`)
    }

    // 记录警告
    const warnings = [...avatarValidation.warnings, ...headerValidation.warnings]
    if (warnings.length > 0) {
      reqLogger.warn('Generation parameter warnings', { warnings })
    }

    // 2. 选择模型和生成参数
    const userTier = request.user_tier || 'free'
    const model = selectModelForUser(userTier)
    
    reqLogger.info('Selected generation model', {
      model,
      user_tier: userTier,
    })

    // 3. 构建提示词
    const avatarPrompt = buildPrompt(avatarOptions)
    const headerPrompt = buildPrompt(headerOptions)
    const avatarParams = getRecommendedParams(avatarOptions)
    const headerParams = getRecommendedParams(headerOptions)

    reqLogger.debug('Prompts and parameters prepared', {
      avatar_prompt_length: avatarPrompt.prompt.length,
      header_prompt_length: headerPrompt.prompt.length,
      avatar_dimensions: `${avatarParams.width}x${avatarParams.height}`,
      header_dimensions: `${headerParams.width}x${headerParams.height}`,
    })

    // 4. 并行生成头像和横幅
    const [avatarResult, headerResult] = await Promise.allSettled([
      generateWithFal({
        prompt: avatarPrompt.prompt,
        negative_prompt: avatarPrompt.negative_prompt,
        model,
        ...avatarParams,
      }, { timeout: 30000, retries: 1 }),
      
      generateWithFal({
        prompt: headerPrompt.prompt,
        negative_prompt: headerPrompt.negative_prompt,
        model,
        ...headerParams,
      }, { timeout: 30000, retries: 1 })
    ])

    // 5. 处理生成结果
    if (avatarResult.status === 'rejected') {
      throw new Error(`Avatar generation failed: ${avatarResult.reason}`)
    }

    if (headerResult.status === 'rejected') {
      throw new Error(`Header generation failed: ${headerResult.reason}`)
    }

    const avatarUrl = avatarResult.value.images[0]?.url
    const headerUrl = headerResult.value.images[0]?.url

    if (!avatarUrl || !headerUrl) {
      throw new Error('Generated images are missing URLs')
    }

    // 6. 计算成本和准备结果
    const totalTime = Date.now() - startTime
    const estimatedCost = estimateGenerationCost(model, avatarParams.width, avatarParams.height) + 
                         estimateGenerationCost(model, headerParams.width, headerParams.height)

    const result: GenerationResult = {
      success: true,
      avatar_url: avatarUrl,
      header_url: headerUrl,
      metadata: {
        request_id: requestId,
        style: request.style,
        palette: request.palette,
        model_used: model,
        generation_time_ms: totalTime,
        estimated_cost_cents: estimatedCost,
        prompt_used: avatarPrompt.prompt, // 使用头像提示词作为代表
        seed: avatarResult.value.seed,
      }
    }

    reqLogger.info('Twitter profile generation completed successfully', {
      type: 'generation_success',
      total_time_ms: totalTime,
      estimated_cost_cents: estimatedCost,
      avatar_dimensions: `${avatarParams.width}x${avatarParams.height}`,
      header_dimensions: `${headerParams.width}x${headerParams.height}`,
    })

    // 记录性能指标
    performanceMonitor.record('twitter_profile_generation', totalTime, true, {
      style: request.style,
      palette: request.palette,
      model: model,
      estimated_cost_cents: estimatedCost,
    })

    return result

  } catch (error) {
    const totalTime = Date.now() - startTime
    const errorMessage = error instanceof Error ? error.message : 'Unknown error'
    const errorCode = error instanceof FalGenerationError ? error.code : 'UNKNOWN_ERROR'

    reqLogger.error('Twitter profile generation failed', {
      type: 'generation_error',
      total_time_ms: totalTime,
      error_code: errorCode,
      error_message: errorMessage,
    })

    // 记录失败的性能指标
    performanceMonitor.record('twitter_profile_generation', totalTime, false, {
      style: request.style,
      palette: request.palette,
      error_code: errorCode,
      error_message: errorMessage,
    })

    return {
      success: false,
      metadata: {
        request_id: requestId,
        style: request.style,
        palette: request.palette,
        model_used: 'unknown',
        generation_time_ms: totalTime,
        estimated_cost_cents: 0,
        prompt_used: '',
      },
      error: {
        code: errorCode,
        message: errorMessage,
        details: error instanceof FalGenerationError ? error.details : undefined,
      }
    }
  }
}

/**
 * 生成单个图像（头像或横幅）
 */
export async function generateSingleImage(
  options: PromptOptions & {
    user_tier?: 'free' | 'starter' | 'premium'
    request_id?: string
  }
): Promise<{
  success: boolean
  image_url?: string
  metadata: {
    request_id: string
    type: string
    style: string
    palette: string
    model_used: string
    generation_time_ms: number
    estimated_cost_cents: number
    seed?: number
  }
  error?: {
    code: string
    message: string
  }
}> {
  const startTime = Date.now()
  const requestId = options.request_id || generateRequestId()
  const reqLogger = createRequestLogger(requestId)

  reqLogger.info('Starting single image generation', {
    type: 'single_generation_start',
    generation_type: options.type,
    style: options.style,
    palette: options.palette,
  })

  try {
    // 验证参数
    const validation = validatePromptOptions(options)
    if (!validation.valid) {
      throw new Error(`Invalid parameters: ${validation.errors.join(', ')}`)
    }

    // 选择模型
    const userTier = options.user_tier || 'free'
    const model = selectModelForUser(userTier)

    // 构建提示词和参数
    const promptData = buildPrompt(options)
    const params = getRecommendedParams(options)

    // 生成图像
    const result = await generateWithFal({
      prompt: promptData.prompt,
      negative_prompt: promptData.negative_prompt,
      model,
      ...params,
    }, { timeout: 30000, retries: 1 })

    const imageUrl = result.images[0]?.url
    if (!imageUrl) {
      throw new Error('Generated image is missing URL')
    }

    const totalTime = Date.now() - startTime
    const estimatedCost = estimateGenerationCost(model, params.width, params.height)

    reqLogger.info('Single image generation completed', {
      type: 'single_generation_success',
      total_time_ms: totalTime,
      estimated_cost_cents: estimatedCost,
    })

    return {
      success: true,
      image_url: imageUrl,
      metadata: {
        request_id: requestId,
        type: options.type,
        style: options.style,
        palette: options.palette,
        model_used: model,
        generation_time_ms: totalTime,
        estimated_cost_cents: estimatedCost,
        seed: result.seed,
      }
    }

  } catch (error) {
    const totalTime = Date.now() - startTime
    const errorMessage = error instanceof Error ? error.message : 'Unknown error'
    const errorCode = error instanceof FalGenerationError ? error.code : 'UNKNOWN_ERROR'

    reqLogger.error('Single image generation failed', {
      type: 'single_generation_error',
      total_time_ms: totalTime,
      error_code: errorCode,
      error_message: errorMessage,
    })

    return {
      success: false,
      metadata: {
        request_id: requestId,
        type: options.type,
        style: options.style,
        palette: options.palette,
        model_used: 'unknown',
        generation_time_ms: totalTime,
        estimated_cost_cents: 0,
      },
      error: {
        code: errorCode,
        message: errorMessage,
      }
    }
  }
}

/**
 * 检查生成服务状态
 */
export async function checkGenerationServiceHealth(): Promise<{
  status: 'healthy' | 'degraded' | 'unhealthy'
  message: string
  checks: {
    fake_provider: boolean
    fal_direct: boolean
    prompt_system: boolean
  }
}> {
  const checks = {
    fake_provider: featureFlags.FAKE_PROVIDER,
    fal_direct: featureFlags.FAL_DIRECT,
    prompt_system: true, // 提示词系统总是可用
  }

  let status: 'healthy' | 'degraded' | 'unhealthy' = 'healthy'
  let message = 'Generation service is operational'

  if (checks.fake_provider) {
    status = 'degraded'
    message = 'Running in fake provider mode'
  } else if (!checks.fal_direct) {
    status = 'unhealthy'
    message = 'Fal.ai direct connection is disabled'
  }

  logger.debug('Generation service health check', {
    type: 'health_check',
    status,
    checks,
  })

  return {
    status,
    message,
    checks,
  }
}

/**
 * 生成请求 ID
 */
function generateRequestId(): string {
  return `req_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`
}