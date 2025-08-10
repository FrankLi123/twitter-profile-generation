/**
 * 调试API - 检查当前配置和feature flags
 */

import { NextResponse } from 'next/server'
import { ff } from '@/lib/feature-flags'
import { featureFlags } from '@/lib/env'
import { namingService } from '@/lib/naming-service'

export async function GET() {
  try {
    const debugInfo = {
      timestamp: new Date().toISOString(),
      feature_flags: {
        ff_hasPreview: ff.hasPreview(),
        ff_useR2Storage: ff.useR2Storage(),
        ff_hasJobSystem: ff.hasJobSystem(),
        ff_isAsync: ff.isAsync(),           // S5 阶段新增
        env_PREVIEW: featureFlags.PREVIEW,
        env_ASSET_STORE: featureFlags.ASSET_STORE,
        env_JOBS: featureFlags.JOBS,
        env_ASYNC: featureFlags.ASYNC,      // S5 阶段新增
      },
      naming_service: {
        enabled: ff.hasPreview(),
        stats: namingService.getStats(),
      },
      generation_method_selection: {
        will_use_s5: ff.isAsync() && ff.hasJobSystem(),              // S5: 异步队列
        will_use_s4: ff.hasPreview() && !ff.isAsync(),               // S4: 预览+命名 (同步)
        will_use_s3: !ff.hasPreview() && featureFlags.ASSET_STORE === 'R2' && !ff.isAsync(),
        will_use_s1: !ff.hasPreview() && featureFlags.ASSET_STORE !== 'R2' && !ff.isAsync(),
      }
    }

    return NextResponse.json(debugInfo)
  } catch (error) {
    return NextResponse.json({
      error: 'Debug failed',
      message: error instanceof Error ? error.message : String(error)
    }, { status: 500 })
  }
}