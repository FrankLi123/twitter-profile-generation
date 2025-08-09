/**
 * Feature Flags 系统
 * 提供运行时功能开关，支持灰度发布和快速回退
 */

import { featureFlags as envFlags } from './env'
import logger from './logger'

// Feature Flag 检查结果
interface FeatureFlagResult {
  enabled: boolean
  reason?: string
  metadata?: Record<string, any>
}

// 灰度策略类型
type RolloutStrategy = 
  | { type: 'percentage'; value: number } // 按百分比
  | { type: 'user_id'; userIds: string[] } // 指定用户
  | { type: 'user_tier'; tiers: string[] } // 按用户层级
  | { type: 'country'; countries: string[] } // 按国家
  | { type: 'always' } // 总是启用
  | { type: 'never' } // 总是禁用

// Feature Flag 配置
interface FeatureFlagConfig {
  enabled: boolean
  rollout?: RolloutStrategy
  dependencies?: string[] // 依赖的其他 Feature Flag
  description?: string
}

// Feature Flags 配置表 - 运行时可调整
const FEATURE_FLAG_CONFIGS: Record<string, FeatureFlagConfig> = {
  // 基础功能开关
  FAKE_PROVIDER: {
    enabled: envFlags.FAKE_PROVIDER,
    description: '使用假数据提供者，用于开发和测试'
  },
  
  FAL_DIRECT: {
    enabled: envFlags.FAL_DIRECT,
    dependencies: ['FAKE_PROVIDER'], // 如果 FAKE_PROVIDER 启用，此功能自动禁用
    description: '直接调用 Fal.ai API 生成图像'
  },

  JOBS: {
    enabled: envFlags.JOBS,
    description: '启用任务系统，支持异步处理和状态跟踪'
  },

  ASSET_STORE_R2: {
    enabled: envFlags.ASSET_STORE === 'R2',
    description: '使用 Cloudflare R2 存储生成的资源'
  },

  PREVIEW: {
    enabled: envFlags.PREVIEW,
    description: '启用预览功能，包括圆形头像和横幅安全区'
  },

  ASYNC: {
    enabled: envFlags.ASYNC,
    dependencies: ['JOBS'],
    description: '启用异步处理，使用队列系统'
  },

  AUTH_GOOGLE: {
    enabled: envFlags.AUTH_GOOGLE,
    description: '启用 Google 登录认证'
  },

  FREE_ANON: {
    enabled: envFlags.FREE_ANON,
    description: '允许匿名用户免费使用'
  },

  PAYWALL: {
    enabled: envFlags.PAYWALL,
    dependencies: ['AUTH_GOOGLE'],
    description: '启用付费功能和限额'
  },

  VARIANTS: {
    enabled: envFlags.VARIANTS,
    dependencies: ['PAYWALL'],
    description: '为付费用户生成多个变体'
  },

  EXTERNAL_API: {
    enabled: envFlags.EXTERNAL_API,
    description: '使用外部独立 API 服务'
  },

  // 提示词模式
  IMAGE_PROMPT_STRICT: {
    enabled: envFlags.IMAGE_PROMPT_MODE === 'strict',
    description: '使用严格的图像提示词模式，更一致但较少变化'
  },

  IMAGE_PROMPT_CREATIVE: {
    enabled: envFlags.IMAGE_PROMPT_MODE === 'creative',
    description: '使用创意的图像提示词模式，更发散但可能不一致'
  },
}

// 检查单个 Feature Flag
export function isFeatureEnabled(
  flagName: string, 
  context: {
    userId?: string
    userTier?: string
    country?: string
    percentage?: number // 0-100，用于 A/B 测试
  } = {}
): FeatureFlagResult {
  const config = FEATURE_FLAG_CONFIGS[flagName]
  
  if (!config) {
    logger.warn(`Unknown feature flag: ${flagName}`)
    return { enabled: false, reason: 'unknown_flag' }
  }

  // 检查依赖关系
  if (config.dependencies) {
    for (const dep of config.dependencies) {
      const depResult = isFeatureEnabled(dep, context)
      if (dep === 'FAKE_PROVIDER' && depResult.enabled) {
        // 特殊逻辑：如果 FAKE_PROVIDER 启用，某些功能应该禁用
        if (['FAL_DIRECT', 'ASYNC', 'PAYWALL'].includes(flagName)) {
          return { 
            enabled: false, 
            reason: 'disabled_by_fake_provider',
            metadata: { dependency: dep }
          }
        }
      } else if (!depResult.enabled && dep !== 'FAKE_PROVIDER') {
        return { 
          enabled: false, 
          reason: 'dependency_disabled',
          metadata: { dependency: dep }
        }
      }
    }
  }

  // 基础开关检查
  if (!config.enabled) {
    return { enabled: false, reason: 'disabled_by_config' }
  }

  // 灰度策略检查
  if (config.rollout) {
    switch (config.rollout.type) {
      case 'never':
        return { enabled: false, reason: 'rollout_never' }
      
      case 'always':
        return { enabled: true, reason: 'rollout_always' }
      
      case 'percentage':
        const userPercentage = context.percentage ?? (
          context.userId ? hashStringToPercentage(context.userId) : 0
        )
        const enabled = userPercentage < config.rollout.value
        return { 
          enabled, 
          reason: enabled ? 'rollout_percentage_included' : 'rollout_percentage_excluded',
          metadata: { userPercentage, threshold: config.rollout.value }
        }
      
      case 'user_id':
        if (!context.userId) {
          return { enabled: false, reason: 'rollout_no_user_id' }
        }
        const included = config.rollout.userIds.includes(context.userId)
        return { 
          enabled: included, 
          reason: included ? 'rollout_user_included' : 'rollout_user_excluded' 
        }
      
      case 'user_tier':
        if (!context.userTier) {
          return { enabled: false, reason: 'rollout_no_user_tier' }
        }
        const tierIncluded = config.rollout.tiers.includes(context.userTier)
        return { 
          enabled: tierIncluded, 
          reason: tierIncluded ? 'rollout_tier_included' : 'rollout_tier_excluded' 
        }
      
      case 'country':
        if (!context.country) {
          return { enabled: false, reason: 'rollout_no_country' }
        }
        const countryIncluded = config.rollout.countries.includes(context.country)
        return { 
          enabled: countryIncluded, 
          reason: countryIncluded ? 'rollout_country_included' : 'rollout_country_excluded' 
        }
    }
  }

  return { enabled: true, reason: 'enabled_by_default' }
}

// 批量检查多个 Feature Flags
export function checkFeatureFlags(
  flagNames: string[], 
  context: Parameters<typeof isFeatureEnabled>[1] = {}
): Record<string, FeatureFlagResult> {
  const results: Record<string, FeatureFlagResult> = {}
  
  for (const flagName of flagNames) {
    results[flagName] = isFeatureEnabled(flagName, context)
  }
  
  return results
}

// 获取所有启用的 Feature Flags
export function getEnabledFeatures(
  context: Parameters<typeof isFeatureEnabled>[1] = {}
): string[] {
  return Object.keys(FEATURE_FLAG_CONFIGS).filter(flagName => 
    isFeatureEnabled(flagName, context).enabled
  )
}

// 辅助函数：将字符串哈希为 0-100 的百分比
function hashStringToPercentage(str: string): number {
  let hash = 0
  for (let i = 0; i < str.length; i++) {
    const char = str.charCodeAt(i)
    hash = ((hash << 5) - hash) + char
    hash = hash & hash // 转为 32 位整数
  }
  return Math.abs(hash) % 100
}

// 导出便捷访问器
export const ff = {
  // 基础功能检查
  useFakeProvider: (context?: Parameters<typeof isFeatureEnabled>[1]) => 
    isFeatureEnabled('FAKE_PROVIDER', context).enabled,
  
  canUseFalDirect: (context?: Parameters<typeof isFeatureEnabled>[1]) => 
    isFeatureEnabled('FAL_DIRECT', context).enabled,
  
  hasJobSystem: (context?: Parameters<typeof isFeatureEnabled>[1]) => 
    isFeatureEnabled('JOBS', context).enabled,
  
  useR2Storage: (context?: Parameters<typeof isFeatureEnabled>[1]) => 
    isFeatureEnabled('ASSET_STORE_R2', context).enabled,
  
  hasPreview: (context?: Parameters<typeof isFeatureEnabled>[1]) => 
    isFeatureEnabled('PREVIEW', context).enabled,
  
  isAsync: (context?: Parameters<typeof isFeatureEnabled>[1]) => 
    isFeatureEnabled('ASYNC', context).enabled,
  
  hasAuth: (context?: Parameters<typeof isFeatureEnabled>[1]) => 
    isFeatureEnabled('AUTH_GOOGLE', context).enabled,
  
  allowFreeAnon: (context?: Parameters<typeof isFeatureEnabled>[1]) => 
    isFeatureEnabled('FREE_ANON', context).enabled,
  
  hasPaywall: (context?: Parameters<typeof isFeatureEnabled>[1]) => 
    isFeatureEnabled('PAYWALL', context).enabled,
  
  generateVariants: (context?: Parameters<typeof isFeatureEnabled>[1]) => 
    isFeatureEnabled('VARIANTS', context).enabled,
  
  useExternalAPI: (context?: Parameters<typeof isFeatureEnabled>[1]) => 
    isFeatureEnabled('EXTERNAL_API', context).enabled,

  // 提示词模式
  useStrictPrompts: (context?: Parameters<typeof isFeatureEnabled>[1]) => 
    isFeatureEnabled('IMAGE_PROMPT_STRICT', context).enabled,
  
  useCreativePrompts: (context?: Parameters<typeof isFeatureEnabled>[1]) => 
    isFeatureEnabled('IMAGE_PROMPT_CREATIVE', context).enabled,
}

// 日志记录 Feature Flag 使用情况
export function logFeatureFlagUsage(flagName: string, result: FeatureFlagResult, context?: any) {
  logger.info(`Feature flag checked: ${flagName}`, {
    type: 'feature_flag',
    flag: flagName,
    enabled: result.enabled,
    reason: result.reason,
    context: context ? { userId: context.userId, userTier: context.userTier } : undefined
  })
}