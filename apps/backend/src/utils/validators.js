import { z } from "zod";

// Rule: Expense me title zaroori hai aur amount number hi hona chahiye (>0)
export const expenseSchema = z.object({
  title: z.string().min(1, "Title is required"),
  amount: z.coerce.number().positive("Amount must be greater than zero"),
  category: z.string().optional(),
  expenseType: z.string().optional(),
  familyMember: z.string().optional(),
  transactionFlow: z.string().optional(),
  notes: z.string().optional(),
  paymentMethod: z.string().optional(),
  description: z.string().optional(),
  date: z.any().optional(),
  staffId: z.any().optional(),
  staffTransactionId: z.any().optional(),
  bankAccountId: z.any().optional(),
  forMonth: z.string().optional(),
  depositDetails: z.any().optional(),
  paymentMode: z.string().optional(),
}).passthrough();

// --- Billing Schemas ---
export const billItemSchema = z.object({
  productId: z.string().optional(),
  name: z.string().min(1, "Item name is required"),
  quantity: z.coerce.number().positive("Quantity must be greater than zero"),
  price: z.coerce.number().nonnegative("Price cannot be negative").optional(),
  rate: z.coerce.number().nonnegative("Rate cannot be negative").optional(),
  total: z.coerce.number().nonnegative("Total cannot be negative").optional(),
}).passthrough().refine(
  (it) => it.price !== undefined || it.rate !== undefined,
  { message: "Either price or rate is required for bill item" }
);

export const createBillSchema = z.object({
  billNumber: z.string().min(1, "Bill number is required"),
  partyId: z.string().optional(),
  customerName: z.string().min(1, "Customer name is required"),
  customerMobile: z.string().optional(),
  customerAddress: z.string().optional(),
  customerGst: z.string().optional(),
  siteName: z.string().optional(),
  date: z.any().optional(), // Can be string or Date
  dueDate: z.any().optional(),
  items: z.array(billItemSchema).min(1, "At least one item is required"),
  total: z.coerce.number().nonnegative("Total amount must be valid").optional(),
  tax: z.coerce.number().nonnegative().optional(),
  discountPercent: z.coerce.number().min(0).max(100).optional(),
  discountAmount: z.coerce.number().nonnegative().optional(),
  discount: z.coerce.number().nonnegative().optional(),
  finalAmount: z.coerce.number().nonnegative("Final amount must be valid"),
  paymentMethod: z.string().optional(),
  paymentMode: z.string().optional(),
  receivedAmount: z.coerce.number().nonnegative().optional(),
  balanceAmount: z.coerce.number().nonnegative().optional(),
  splitPayments: z.any().optional(),
  notes: z.string().optional(),
  status: z.string().optional(),
  billImageUrl: z.string().nullable().optional(),
  billImageUrls: z.array(z.string()).optional(),
}).passthrough();

// --- Purchase Schemas ---
export const purchaseItemSchema = z.object({
  productId: z.string().optional(),
  name: z.string().min(1, "Item name is required"),
  quantity: z.coerce.number().positive("Quantity must be greater than zero"),
  price: z.coerce.number().nonnegative("Price cannot be negative").optional(),
  rate: z.coerce.number().nonnegative("Rate cannot be negative").optional(),
  total: z.coerce.number().nonnegative("Total cannot be negative").optional(),
}).passthrough();

export const createPurchaseSchema = z.object({
  purchaseNumber: z.string().optional(),
  partyId: z.string().optional(),
  supplierName: z.string().optional(),
  date: z.any().optional(),
  items: z.array(purchaseItemSchema).min(1, "At least one item is required"),
  finalAmount: z.coerce.number().nonnegative("Final amount is required"),
  amountPaid: z.coerce.number().nonnegative().optional(),
  paymentMethod: z.string().optional(),
}).passthrough();