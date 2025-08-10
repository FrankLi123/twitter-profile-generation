/**
 * 命名服务 - 使用 LLM 生成 Twitter 用户名和 Bio
 * 支持缓存、预算控制和内容过滤
 */

import OpenAI from 'openai'
import { env } from './env'
import logger from './logger'
import type { 
  NamingRequest, 
  NamingResult, 
  NamingCandidate, 
  NamingConfig,
  NamingConstraints,
  NamingCacheEntry,
  NamingBudgetUsage
} from '@/types/naming'
import { DEFAULT_NAMING_CONFIG, DEFAULT_NAMING_CONSTRAINTS } from '@/types/naming'

class NamingService {
  private openai: OpenAI | null = null
  private config: NamingConfig
  private constraints: NamingConstraints
  private cache: Map<string, NamingCacheEntry> = new Map()
  private dailyUsage: Map<string, NamingBudgetUsage> = new Map()

  constructor() {
    this.config = { ...DEFAULT_NAMING_CONFIG }
    this.constraints = { ...DEFAULT_NAMING_CONSTRAINTS }
    
    // 应用环境变量覆盖（在初始化OpenAI客户端之前）
    if (env.LLM_MODEL) this.config.model = env.LLM_MODEL
    if (env.LLM_TIMEOUT_MS) this.config.timeout_ms = env.LLM_TIMEOUT_MS
    if (env.LLM_DAILY_BUDGET_USD) this.config.daily_budget_usd = env.LLM_DAILY_BUDGET_USD

    // 初始化 OpenAI 客户端（使用更新后的配置）
    if (env.OPENAI_API_KEY) {
      this.openai = new OpenAI({
        apiKey: env.OPENAI_API_KEY,
        timeout: this.config.timeout_ms,
        maxRetries: 2, // 增加重试次数
      })
    }
  }

  /**
   * 生成候选名字和 Bio
   */
  async generateCandidates(request: NamingRequest): Promise<NamingResult> {
    const startTime = Date.now()
    
    try {
      // 验证输入
      const validationError = this.validateRequest(request)
      if (validationError) {
        return {
          success: false,
          error: {
            code: 'INVALID_REQUEST',
            message: validationError
          }
        }
      }

      // 检查预算
      const budgetCheck = await this.checkDailyBudget()
      if (!budgetCheck.allowed) {
        return {
          success: false,
          error: {
            code: 'BUDGET_EXHAUSTED',
            message: `Daily budget of $${this.config.daily_budget_usd} exceeded`,
            details: budgetCheck.usage
          }
        }
      }

      // 检查缓存
      const cacheKey = this.buildCacheKey(request)
      const cached = this.getFromCache(cacheKey)
      if (cached) {
        logger.info('Naming cache hit', { 
          type: 'naming_cache_hit',
          cache_key: cacheKey,
          hit_count: cached.hit_count + 1
        })
        
        cached.hit_count++
        return {
          success: true,
          data: {
            candidates: cached.candidates,
            provider: cached.provider,
            model: cached.model,
            generation_time_ms: Date.now() - startTime,
            cached: true,
            cache_key: cacheKey
          }
        }
      }

      // 检查服务可用性
      if (!this.openai) {
        return {
          success: false,
          error: {
            code: 'SERVICE_UNAVAILABLE',
            message: 'OpenAI client not initialized. Check OPENAI_API_KEY.'
          }
        }
      }

      // 生成候选项
      const candidates = await this.generateWithOpenAI(request)
      const generationTime = Date.now() - startTime

      // 内容过滤
      const filteredCandidates = candidates.filter(candidate => 
        this.validateCandidate(candidate)
      )

      if (filteredCandidates.length === 0) {
        return {
          success: false,
          error: {
            code: 'ALL_CANDIDATES_FILTERED',
            message: 'All generated candidates were filtered out due to content policy violations'
          }
        }
      }

      // 缓存结果
      this.setCache(cacheKey, {
        key: cacheKey,
        candidates: filteredCandidates,
        provider: this.config.provider,
        model: this.config.model,
        created_at: Date.now(),
        expires_at: Date.now() + (this.config.cache_ttl_minutes * 60 * 1000),
        hit_count: 0
      })

      // 更新预算使用情况（估算）
      const estimatedCost = this.estimateCost(candidates.length)
      await this.updateBudgetUsage(estimatedCost)

      logger.info('Naming generation completed', {
        type: 'naming_generation',
        request_hash: this.hashRequest(request),
        candidates_count: filteredCandidates.length,
        generation_time_ms: generationTime,
        estimated_cost_cents: estimatedCost,
        provider: this.config.provider,
        model: this.config.model
      })

      return {
        success: true,
        data: {
          candidates: filteredCandidates,
          provider: this.config.provider,
          model: this.config.model,
          generation_time_ms: generationTime,
          cost_cents: estimatedCost,
          cached: false
        }
      }

    } catch (error) {
      const generationTime = Date.now() - startTime
      
      logger.error('Naming generation failed', {
        type: 'naming_error',
        error: error instanceof Error ? error.message : String(error),
        request_hash: this.hashRequest(request),
        generation_time_ms: generationTime
      })

      return {
        success: false,
        error: {
          code: 'GENERATION_FAILED',
          message: error instanceof Error ? error.message : 'Unknown error occurred',
          details: error
        }
      }
    }
  }

  /**
   * 使用 OpenAI 生成候选项
   */
  private async generateWithOpenAI(request: NamingRequest): Promise<NamingCandidate[]> {
    const prompt = this.buildPrompt(request)
    
    const requestPayload = {
      model: this.config.model,
      messages: [
        {
          role: 'system',
          content: 'You are a creative Twitter username and bio generator. Generate engaging, authentic-sounding Twitter profiles that match the given style and aesthetic.'
        },
        {
          role: 'user',
          content: prompt
        }
      ],
      max_tokens: this.config.max_tokens,
      temperature: this.config.temperature,
      response_format: { type: 'json_object' }
    }

    logger.info('OpenAI API call initiated', {
      type: 'openai_api_call',
      model: this.config.model,
      timeout_ms: this.config.timeout_ms,
      max_tokens: this.config.max_tokens,
      temperature: this.config.temperature,
      prompt_length: prompt.length,
      request_payload: {
        model: requestPayload.model,
        messages_count: requestPayload.messages.length,
        system_message_length: requestPayload.messages[0].content.length,
        user_message_length: requestPayload.messages[1].content.length,
        max_tokens: requestPayload.max_tokens,
        temperature: requestPayload.temperature,
        response_format: requestPayload.response_format
      },
      full_prompt: prompt // 完整的提示词，方便调试
    })
    
    const apiCallStartTime = Date.now()
    const completion = await this.openai!.chat.completions.create(requestPayload)
    const apiCallDuration = Date.now() - apiCallStartTime

    logger.info('OpenAI API call completed', {
      type: 'openai_api_response',
      api_call_duration_ms: apiCallDuration,
      response_metadata: {
        id: completion.id,
        object: completion.object,
        created: completion.created,
        model: completion.model,
        choices_count: completion.choices.length,
        usage: completion.usage ? {
          prompt_tokens: completion.usage.prompt_tokens,
          completion_tokens: completion.usage.completion_tokens,
          total_tokens: completion.usage.total_tokens,
          estimated_cost_usd: completion.usage.total_tokens * 0.00015 / 1000 // GPT-4o-mini估算
        } : null,
        finish_reason: completion.choices[0]?.finish_reason,
        response_length: completion.choices[0]?.message?.content?.length || 0
      }
    })

    const response = completion.choices[0]?.message?.content
    if (!response) {
      logger.error('Empty response from OpenAI', {
        type: 'openai_empty_response',
        completion_id: completion.id,
        choices: completion.choices,
        usage: completion.usage
      })
      throw new Error('No response from OpenAI')
    }

    logger.debug('OpenAI raw response content', {
      type: 'openai_raw_response',
      completion_id: completion.id,
      content_preview: response.substring(0, 200),
      content_length: response.length,
      full_content: response // 完整响应内容，用于调试
    })

    try {
      const parsed = JSON.parse(response)
      
      logger.debug('OpenAI response parsed successfully', {
        type: 'openai_parse_success',
        completion_id: completion.id,
        parsed_structure: {
          has_candidates: !!parsed.candidates,
          candidates_count: Array.isArray(parsed.candidates) ? parsed.candidates.length : 0,
          keys: Object.keys(parsed)
        }
      })
      
      const candidates = this.parseOpenAIResponse(parsed)
      
      logger.info('OpenAI candidates processed', {
        type: 'openai_candidates_processed',
        completion_id: completion.id,
        candidates_count: candidates.length,
        candidates_preview: candidates.map(c => ({
          name: c.name,
          bio_length: c.bio.length,
          confidence: c.confidence
        }))
      })
      
      return candidates
      
    } catch (parseError) {
      logger.error('Failed to parse OpenAI response', {
        type: 'openai_parse_error',
        completion_id: completion.id,
        response_preview: response.substring(0, 500),
        response_length: response.length,
        error: parseError instanceof Error ? parseError.message : String(parseError),
        full_response: response // 完整响应，方便调试解析问题
      })
      throw new Error('Failed to parse AI response')
    }
  }

  /**
   * 构建提示词
   */
  private buildPrompt(request: NamingRequest): string {
    const { style, palette, locale = 'en', count = 3, user_context } = request
    
    return `Generate ${count} creative Twitter username and bio combinations for a ${style} aesthetic with ${palette} color palette.

Requirements:
- Username: max ${this.constraints.max_name_length} characters, no spaces, creative but memorable
- Bio: max ${this.constraints.max_bio_length} characters, engaging and personality-driven
- Match the ${style} style (e.g., professional = clean/minimal, cyberpunk = techy/futuristic, vintage = classic/nostalgic)
- Reflect ${palette} color mood (e.g., blue = calm/trustworthy, purple = creative/mystical, orange = energetic/warm)
- Language: ${locale}
- Avoid: trademarks, explicit content, misleading claims, @symbols, URLs
${user_context ? `- Additional context: ${user_context}` : ''}

Return JSON format:
{
  "candidates": [
    {
      "name": "username_here",
      "bio": "bio_here", 
      "confidence": 0.9,
      "reasoning": "brief explanation"
    }
  ]
}`
  }

  /**
   * 解析 OpenAI 响应
   */
  private parseOpenAIResponse(response: any): NamingCandidate[] {
    if (!response.candidates || !Array.isArray(response.candidates)) {
      throw new Error('Invalid response format: missing candidates array')
    }

    return response.candidates.map((candidate: any) => ({
      name: String(candidate.name || '').trim(),
      bio: String(candidate.bio || '').trim(),
      confidence: Number(candidate.confidence || 0.5),
      reasoning: candidate.reasoning ? String(candidate.reasoning).trim() : undefined
    })).filter((candidate: NamingCandidate) => 
      candidate.name && candidate.bio
    )
  }

  /**
   * 验证请求参数
   */
  private validateRequest(request: NamingRequest): string | null {
    if (!request.style) return 'Style is required'
    if (!request.palette) return 'Palette is required'
    if (request.count && (request.count < 1 || request.count > 10)) {
      return 'Count must be between 1 and 10'
    }
    return null
  }

  /**
   * 验证候选项内容
   */
  private validateCandidate(candidate: NamingCandidate): boolean {
    const { name, bio } = candidate

    // 长度检查
    if (name.length > this.constraints.max_name_length) return false
    if (bio.length > this.constraints.max_bio_length) return false

    // 违禁词检查
    const text = `${name} ${bio}`.toLowerCase()
    for (const word of this.constraints.banned_words) {
      if (text.includes(word.toLowerCase())) return false
    }

    // 模式检查
    if (this.constraints.forbidden_patterns) {
      for (const pattern of this.constraints.forbidden_patterns) {
        if (pattern.test(text)) return false
      }
    }

    return true
  }

  /**
   * 构建缓存键
   */
  private buildCacheKey(request: NamingRequest): string {
    const { style, palette, locale = 'en', count = 3 } = request
    return `naming:${style}:${palette}:${locale}:${count}`
  }

  /**
   * 哈希请求用于日志
   */
  private hashRequest(request: NamingRequest): string {
    return Buffer.from(JSON.stringify(request)).toString('base64').slice(0, 8)
  }

  /**
   * 从缓存获取
   */
  private getFromCache(key: string): NamingCacheEntry | null {
    const entry = this.cache.get(key)
    if (!entry) return null
    
    if (Date.now() > entry.expires_at) {
      this.cache.delete(key)
      return null
    }
    
    return entry
  }

  /**
   * 设置缓存
   */
  private setCache(key: string, entry: NamingCacheEntry): void {
    this.cache.set(key, entry)
    
    // 清理过期缓存
    this.cleanExpiredCache()
  }

  /**
   * 清理过期缓存
   */
  private cleanExpiredCache(): void {
    const now = Date.now()
    for (const [key, entry] of this.cache.entries()) {
      if (now > entry.expires_at) {
        this.cache.delete(key)
      }
    }
  }

  /**
   * 检查每日预算
   */
  private async checkDailyBudget(): Promise<{ allowed: boolean; usage: NamingBudgetUsage }> {
    const today = new Date().toISOString().split('T')[0]
    const usage = this.dailyUsage.get(today) || {
      date: today,
      total_requests: 0,
      total_tokens: 0,
      total_cost_cents: 0,
      remaining_budget_cents: this.config.daily_budget_usd * 100,
      is_exhausted: false
    }

    return {
      allowed: !usage.is_exhausted,
      usage
    }
  }

  /**
   * 更新预算使用情况
   */
  private async updateBudgetUsage(costCents: number): Promise<void> {
    const today = new Date().toISOString().split('T')[0]
    const usage = this.dailyUsage.get(today) || {
      date: today,
      total_requests: 0,
      total_tokens: 0,
      total_cost_cents: 0,
      remaining_budget_cents: this.config.daily_budget_usd * 100,
      is_exhausted: false
    }

    usage.total_requests++
    usage.total_cost_cents += costCents
    usage.remaining_budget_cents = Math.max(0, usage.remaining_budget_cents - costCents)
    usage.is_exhausted = usage.remaining_budget_cents <= 0

    this.dailyUsage.set(today, usage)
  }

  /**
   * 估算生成成本
   */
  private estimateCost(candidateCount: number): number {
    // GPT-4o-mini 大约 $0.00015/1K tokens
    // 估算每个候选项使用约 100 tokens
    const estimatedTokens = candidateCount * 100
    const costPerToken = 0.00015 / 1000
    return Math.ceil(estimatedTokens * costPerToken * 100) // 转换为分
  }

  /**
   * 获取服务统计
   */
  getStats() {
    const today = new Date().toISOString().split('T')[0]
    const usage = this.dailyUsage.get(today)
    
    return {
      cache_size: this.cache.size,
      daily_usage: usage,
      config: {
        provider: this.config.provider,
        model: this.config.model,
        daily_budget_usd: this.config.daily_budget_usd,
        cache_ttl_minutes: this.config.cache_ttl_minutes
      }
    }
  }
}

// 导出单例实例
export const namingService = new NamingService()
export default namingService