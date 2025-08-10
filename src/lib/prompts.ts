/**
 * 图像提示词模板系统
 * 管理头像和横幅生成的提示词模板
 */

import { featureFlags } from './env'
import logger from './logger'

// 风格类型
export type StyleSlug = 'professional' | 'cyberpunk' | 'vintage'

// 调色板类型
export type PaletteSlug = 'blue' | 'purple' | 'orange' | 'green' | 'monochrome'

// 生成类型
export type GenerationType = 'avatar' | 'header'

// 提示词模式
export type PromptMode = 'strict' | 'creative'

// 调色板定义
export const PALETTES: Record<PaletteSlug, {
  name: string
  colors: string[]
  description: string
  keywords: string
}> = {
  blue: {
    name: '海洋蓝',
    colors: ['#0066CC', '#4A90E2', '#7BB3F0'],
    description: '专业、可信、冷静',
    keywords: 'blue tones, ocean blue, professional blue, cool colors'
  },
  purple: {
    name: '神秘紫',
    colors: ['#6B46C1', '#8B5CF6', '#A78BFA'],
    description: '创意、神秘、高端',
    keywords: 'purple tones, violet, lavender, mystical colors'
  },
  orange: {
    name: '活力橙',
    colors: ['#EA580C', '#FB923C', '#FED7AA'],
    description: '活力、热情、创新',
    keywords: 'orange tones, warm colors, energetic orange, sunset colors'
  },
  green: {
    name: '自然绿',
    colors: ['#059669', '#34D399', '#A7F3D0'],
    description: '自然、成长、平衡',
    keywords: 'green tones, nature green, forest colors, growth colors'
  },
  monochrome: {
    name: '黑白灰',
    colors: ['#000000', '#6B7280', '#FFFFFF'],
    description: '简约、经典、永恒',
    keywords: 'monochrome, black and white, grayscale, minimalist colors'
  }
}

// 风格定义
export const STYLES: Record<StyleSlug, {
  name: string
  description: string
  avatar_base: string
  header_base: string
  negative_prompt_additions?: string
}> = {
  professional: {
    name: '写实专业',
    description: '适合商务、职场、专业形象',
    avatar_base: 'close-up headshot, soft key lighting, clean background, subtle bokeh, symmetry, center composition, photorealistic, professional portrait',
    header_base: 'clean minimal background, soft gradients, professional layout, corporate design, subtle patterns, wide banner format 3:1 ratio',
    negative_prompt_additions: 'casual clothes, unprofessional, messy hair, poor lighting'
  },
  cyberpunk: {
    name: '赛博霓虹',
    description: '科技感、未来感、霓虹风格',
    avatar_base: 'cyberpunk portrait, neon rim lighting, futuristic cityscape backdrop, holographic textures, digital glitch effects, high contrast',
    header_base: 'cyberpunk cityscape, neon lights, digital interface elements, futuristic architecture, holographic effects, wide tech banner 3:1',
    negative_prompt_additions: 'natural lighting, organic textures, vintage elements'
  },
  vintage: {
    name: '复古底片',
    description: '怀旧、温馨、胶片质感',
    avatar_base: 'vintage film photography, analog portrait, film grain texture, warm color grading, soft focus, retro lighting, classic composition',
    header_base: 'vintage film aesthetic, analog textures, warm color palette, retro patterns, film grain, classic banner layout 3:1',
    negative_prompt_additions: 'digital effects, neon colors, modern elements, sharp digital quality'
  }
}

// 提示词构建选项
export interface PromptOptions {
  style: StyleSlug
  palette: PaletteSlug
  type: GenerationType
  with_photo?: boolean
  mode?: PromptMode
  seed?: number
  additional_keywords?: string[]
  user_prompt?: string // 用户自定义提示词
}

/**
 * 构建完整的提示词
 */
export function buildPrompt(options: PromptOptions): {
  prompt: string
  negative_prompt: string
  metadata: {
    style: string
    palette: string
    type: string
    mode: string
    version: string
  }
} {
  const style = STYLES[options.style]
  const palette = PALETTES[options.palette]
  const mode = options.mode || (featureFlags.IMAGE_PROMPT_MODE as PromptMode) || 'strict'
  
  logger.debug('Building prompt', {
    type: 'prompt_build',
    style: options.style,
    palette: options.palette,
    generation_type: options.type,
    mode,
    with_photo: options.with_photo,
  })

  // 基础提示词
  const basePrompt = options.type === 'avatar' ? style.avatar_base : style.header_base

  // 调色板关键词
  const paletteKeywords = palette.keywords

  // 人像相关关键词
  const photoKeywords = options.with_photo ? 
    'human subject, portrait photography, facial features, expressive eyes' : 
    'abstract composition, no human subjects, artistic design'

  // 模式相关调整
  const modeModifiers = mode === 'strict' ? 
    'consistent style, uniform lighting, clean composition, professional quality' :
    'creative interpretation, artistic freedom, experimental composition, unique perspective'

  // 质量关键词
  const qualityKeywords = [
    'high quality', 'detailed', 'sharp focus', 'professional photography',
    '8k resolution', 'award winning', 'masterpiece'
  ].join(', ')

  // 尺寸和比例关键词
  const dimensionKeywords = options.type === 'avatar' ?
    'square format, centered composition, close-up framing' :
    'wide banner format, 3:1 aspect ratio, horizontal composition, twitter header layout'

  // 构建完整提示词
  const promptParts = [
    basePrompt,
    paletteKeywords,
    photoKeywords,
    modeModifiers,
    dimensionKeywords,
    qualityKeywords,
  ]

  // 添加用户自定义关键词
  if (options.additional_keywords?.length) {
    promptParts.push(options.additional_keywords.join(', '))
  }

  // 添加用户自定义提示词
  if (options.user_prompt) {
    promptParts.unshift(options.user_prompt) // 放在最前面，优先级最高
  }

  const prompt = promptParts.filter(Boolean).join(', ')

  // 构建负向提示词
  const negativePromptParts = [
    // 基础负向提示词
    'blurry', 'low quality', 'distorted', 'deformed',
    'watermark', 'signature', 'logo', 'text', 'words', 'letters',
    'bad anatomy', 'bad hands', 'missing fingers', 'extra limbs',
    'mutated', 'disfigured', 'ugly', 'gross proportions',
    'out of frame', 'cropped', 'worst quality', 'low contrast',
    
    // 风格特定的负向提示词
    style.negative_prompt_additions,
    
    // 类型特定的负向提示词
    options.type === 'avatar' ? 
      'full body, wide shot, landscape orientation, banner format' :
      'portrait orientation, square format, close-up, facial close-up',
      
    // 调色板冲突的颜色（简化处理）
    options.palette === 'monochrome' ? 'bright colors, neon colors, rainbow' : '',
  ]

  const negative_prompt = negativePromptParts.filter(Boolean).join(', ')

  const result = {
    prompt,
    negative_prompt,
    metadata: {
      style: options.style,
      palette: options.palette,
      type: options.type,
      mode,
      version: 'v1.0',
    }
  }

  logger.debug('Prompt built successfully', {
    type: 'prompt_built',
    prompt_length: prompt.length,
    negative_prompt_length: negative_prompt.length,
    metadata: result.metadata,
  })

  return result
}

/**
 * 获取推荐的生成参数
 */
export function getRecommendedParams(options: PromptOptions): {
  width: number
  height: number
  num_inference_steps: number
  guidance_scale: number
  safety_tolerance: number
} {
  const baseParams = {
    num_inference_steps: 4, // FLUX Schnell 推荐值
    guidance_scale: 3.5,
    safety_tolerance: 2,
  }

  if (options.type === 'avatar') {
    return {
      ...baseParams,
      width: 400,
      height: 400,
    }
  } else {
    return {
      ...baseParams,
      width: 1500,
      height: 500,
    }
  }
}

/**
 * 验证提示词选项
 */
export function validatePromptOptions(options: Partial<PromptOptions>): {
  valid: boolean
  errors: string[]
  warnings: string[]
} {
  const errors: string[] = []
  const warnings: string[] = []

  // 必需字段检查
  if (!options.style) {
    errors.push('Style is required')
  } else if (!STYLES[options.style]) {
    errors.push(`Invalid style: ${options.style}`)
  }

  if (!options.palette) {
    errors.push('Palette is required')
  } else if (!PALETTES[options.palette]) {
    errors.push(`Invalid palette: ${options.palette}`)
  }

  if (!options.type) {
    errors.push('Generation type is required')
  } else if (!['avatar', 'header'].includes(options.type)) {
    errors.push(`Invalid type: ${options.type}`)
  }

  // 警告检查
  if (options.user_prompt && options.user_prompt.length > 200) {
    warnings.push('User prompt is very long, may affect generation quality')
  }

  if (options.additional_keywords && options.additional_keywords.length > 10) {
    warnings.push('Too many additional keywords may dilute the prompt')
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
  }
}

/**
 * 获取可用的风格列表
 */
export function getAvailableStyles(): Array<{
  slug: StyleSlug
  name: string
  description: string
}> {
  return Object.entries(STYLES).map(([slug, style]) => ({
    slug: slug as StyleSlug,
    name: style.name,
    description: style.description,
  }))
}

/**
 * 获取可用的调色板列表
 */
export function getAvailablePalettes(): Array<{
  slug: PaletteSlug
  name: string
  colors: string[]
  description: string
}> {
  return Object.entries(PALETTES).map(([slug, palette]) => ({
    slug: slug as PaletteSlug,
    name: palette.name,
    colors: palette.colors,
    description: palette.description,
  }))
}