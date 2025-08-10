/**
 * QStash 队列客户端
 * S5 阶段：异步任务队列的核心服务
 */

import { env } from './env'
import logger from './logger'
import { qstashMonitor } from './qstash-monitor'

export interface QueueJobPayload {
  job_id: string
  style: string
  palette: string
  with_photo?: boolean
  user_prompt?: string
  additional_keywords?: string[]
  retry_count?: number
}

export interface QStashClient {
  publish(payload: QueueJobPayload): Promise<{ success: boolean; message_id?: string; error?: string }>
  verifySignature(body: string, signature: string): boolean
}

class QStashClientImpl implements QStashClient {
  private readonly baseUrl: string
  private readonly token: string
  private readonly webhookUrl: string
  private readonly isDevelopment: boolean

  constructor() {
    if (!env.featureFlags.ASYNC) {
      throw new Error('QStash client requires FF_ASYNC=true')
    }

    this.isDevelopment = env.NODE_ENV === 'development'
    this.baseUrl = 'https://qstash.upstash.io/v2'
    this.token = env.QSTASH_TOKEN!
    this.webhookUrl = `${env.APP_URL}/webhooks/qstash`

    logger.info('QStash client initialized', {
      webhook_url: this.webhookUrl,
      has_token: !!this.token,
      is_development: this.isDevelopment
    })
  }

  /**
   * 发布任务到队列
   */
  async publish(payload: QueueJobPayload): Promise<{ success: boolean; message_id?: string; error?: string }> {
    const startTime = Date.now()
    
    try {
      logger.info('Publishing job to QStash', {
        type: 'qstash_publish_start',
        job_id: payload.job_id,
        retry_count: payload.retry_count || 0,
        payload_size: JSON.stringify(payload).length,
        webhook_url: this.webhookUrl,
        queue_config: {
          retries: 3,
          retry_delay: '2s',
          has_deduplication: true
        }
      })

      const response = await fetch(`${this.baseUrl}/publish/${encodeURIComponent(this.webhookUrl)}`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${this.token}`,
          'Content-Type': 'application/json',
          'Upstash-Forward-Authorization': `Bearer ${this.token}`,
          // 配置重试策略
          'Upstash-Retries': '3',
          'Upstash-Retry-Delay': '2s',
          // 幂等键防止重复投递
          'Upstash-Deduplication-Id': `job-${payload.job_id}-${payload.retry_count || 0}`,
        },
        body: JSON.stringify(payload)
      })

      const result = await response.json()
      const duration = Date.now() - startTime

      if (response.ok) {
        logger.info('Job published successfully', {
          type: 'qstash_publish_success',
          job_id: payload.job_id,
          message_id: result.messageId,
          duration_ms: duration,
          queue_position: result.queueLength || 'unknown',
          estimated_delivery: result.deliveryDelay || 'immediate'
        })
        
        // 记录发布成功的监控指标
        qstashMonitor.recordJobPublished(payload.job_id, result.messageId)
        
        return {
          success: true,
          message_id: result.messageId
        }
      } else {
        logger.error('Failed to publish job to QStash', {
          type: 'qstash_publish_error',
          job_id: payload.job_id,
          status: response.status,
          status_text: response.statusText,
          error_details: result,
          duration_ms: duration,
          headers: Object.fromEntries(response.headers.entries())
        })
        
        return {
          success: false,
          error: result.error || `HTTP ${response.status}: ${response.statusText}`
        }
      }

    } catch (error) {
      const duration = Date.now() - startTime
      
      logger.error('QStash publish error', {
        job_id: payload.job_id,
        error: error instanceof Error ? error.message : 'Unknown error',
        duration_ms: duration
      })
      
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error'
      }
    }
  }

  /**
   * 验证QStash Webhook签名
   */
  verifySignature(body: string, signature: string): boolean {
    try {
      // QStash使用HMAC-SHA256签名
      const crypto = require('crypto')
      const currentKey = env.QSTASH_CURRENT_SIGNING_KEY!
      const nextKey = env.QSTASH_NEXT_SIGNING_KEY
      
      // 计算当前密钥的签名
      const currentSignature = crypto
        .createHmac('sha256', currentKey)
        .update(body)
        .digest('base64')
      
      // 验证当前密钥
      if (signature === currentSignature) {
        return true
      }
      
      // 如果有下一个密钥，也验证它（用于密钥轮换）
      if (nextKey) {
        const nextSignature = crypto
          .createHmac('sha256', nextKey)
          .update(body)
          .digest('base64')
        
        if (signature === nextSignature) {
          return true
        }
      }
      
      logger.warn('QStash signature verification failed', {
        expected_current: currentSignature,
        received: signature,
        has_next_key: !!nextKey
      })
      
      return false
      
    } catch (error) {
      logger.error('QStash signature verification error', {
        error: error instanceof Error ? error.message : 'Unknown error'
      })
      return false
    }
  }
}

// 单例实例
let _qstashClient: QStashClient | null = null

export function getQStashClient(): QStashClient {
  if (!env.featureFlags.ASYNC) {
    throw new Error('QStash client is not enabled. Set FF_ASYNC=true to use queue functionality.')
  }
  
  if (!_qstashClient) {
    _qstashClient = new QStashClientImpl()
  }
  return _qstashClient
}

// 便捷导出（仅在ASYNC启用时）
export const qstashClient = env.featureFlags.ASYNC ? getQStashClient() : null