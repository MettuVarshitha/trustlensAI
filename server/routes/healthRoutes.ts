import { Router } from 'express';
import { config } from '../config.ts';
import {
  checkSupabaseConnectivity,
  validateSupabaseEnv,
} from '../services/supabaseClient.ts';

const router = Router();

router.get('/', (_req, res) => {
  const supabaseEnv = validateSupabaseEnv();
  res.json({
    status: 'ok',
    service: 'TrustLens AI',
    dataBackend: config.dataBackend,
    supabaseConfigured: supabaseEnv.configured,
  });
});

router.get('/supabase', async (_req, res) => {
  const report = await checkSupabaseConnectivity();
  const httpStatus = report.status === 'ok' ? 200 : 503;
  res.status(httpStatus).json(report);
});

export default router;
