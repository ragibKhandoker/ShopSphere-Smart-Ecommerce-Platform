import { Router } from 'express';
import { subscribe } from '../controllers/newsletterController.ts';

const router = Router();

router.post('/', subscribe);

export default router;
