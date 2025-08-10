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
        env_PREVIEW: featureFlags.PREVIEW,
        env_ASSET_STORE: featureFlags.ASSET_STORE,
        env_JOBS: featureFlags.JOBS,
      },
      naming_service: {
        enabled: ff.hasPreview(),
        stats: namingService.getStats(),
      },
      generation_method_selection: {
        will_use_s4: ff.hasPreview(),
        will_use_s3: !ff.hasPreview() && featureFlags.ASSET_STORE === 'R2',
        will_use_s1: !ff.hasPreview() && featureFlags.ASSET_STORE !== 'R2',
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