import express from 'express';
import { protect } from '../../../middleware/authmiddleware.js';
import {
  createLead,
  getLeads,
  getLeadById,
  updateLead,
  deleteLead,
  convertLeadToCustomer,
} from '../controllers/leadController.js';

const router = express.Router();

router.route('/').post(protect, createLead).get(protect, getLeads);
router.route('/:id').get(protect, getLeadById).put(protect, updateLead).delete(protect, deleteLead);
router.post('/:id/convert', protect, convertLeadToCustomer);

export default router;