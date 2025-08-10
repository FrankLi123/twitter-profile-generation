/**
 * 队列统计和监控端点
 * GET /api/queue/stats
 */

import { NextResponse } from 'next/server'
import { qstashMonitor } from '@/lib/qstash-monitor'
import { ff } from '@/lib/feature-flags'
import logger from '@/lib/logger'

export async function GET() {
  try {
    // 检查队列功能是否启用
    if (!ff.isAsync()) {
      return NextResponse.json({
        success: false,
        error: {
          code: 'QUEUE_DISABLED',
          message: 'Queue monitoring is not available when FF_ASYNC is disabled'
        }
      }, { status: 503 })
    }

    const metrics = qstashMonitor.getQueueMetrics()
    
    // 计算健康状态
    const health = {
      status: 'healthy' as 'healthy' | 'degraded' | 'unhealthy',
      issues: [] as string[]
    }

    // 健康检查规则
    if (metrics.success_rate < 0.95 && metrics.total_published > 10) {
      health.status = 'degraded'
      health.issues.push(`Low success rate: ${(metrics.success_rate * 100).toFixed(1)}%`)
    }

    if (metrics.average_queue_delay_ms > 30000) { // 30秒
      health.status = 'degraded'
      health.issues.push(`High queue delay: ${metrics.average_queue_delay_ms}ms`)
    }

    if (metrics.current_queue_depth > 50) {
      health.status = 'degraded'
      health.issues.push(`High queue depth: ${metrics.current_queue_depth}`)
    }

    if (metrics.retry_rate > 0.2 && metrics.total_published > 5) {
      health.status = 'degraded'
      health.issues.push(`High retry rate: ${(metrics.retry_rate * 100).toFixed(1)}%`)
    }

    if (health.issues.length > 2) {
      health.status = 'unhealthy'
    }

    const response = {
      success: true,
      data: {
        timestamp: new Date().toISOString(),
        health,
        metrics: {
          ...metrics,
          // 转换为更友好的格式
          success_rate_percent: Math.round(metrics.success_rate * 100),
          retry_rate_percent: Math.round(metrics.retry_rate * 100),
          average_queue_delay_seconds: Math.round(metrics.average_queue_delay_ms / 1000),
          average_processing_time_seconds: Math.round(metrics.average_processing_time_ms / 1000)
        },
        feature_flags: {
          async_enabled: ff.isAsync(),
          jobs_enabled: ff.hasJobSystem(),
          preview_enabled: ff.hasPreview()
        }
      }
    }

    logger.info('Queue stats requested', {
      type: 'queue_stats_request',
      health_status: health.status,
      metrics_summary: {
        total_published: metrics.total_published,
        success_rate: metrics.success_rate,
        current_queue_depth: metrics.current_queue_depth
      }
    })

    return NextResponse.json(response)

  } catch (error) {
    logger.error('Queue stats API error', {
      type: 'queue_stats_error',
      error: error instanceof Error ? error.message : String(error)
    })

    return NextResponse.json({
      success: false,
      error: {
        code: 'INTERNAL_ERROR',
        message: 'Failed to get queue statistics'
      }
    }, { status: 500 })
  }
}