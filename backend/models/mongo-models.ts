import { model, models, Schema } from 'mongoose';
import type {
  AuditLog,
  CardPaymentTransaction,
  LedgerEntry,
  Caretaker,
  CoOwner,
  DocumentAsset,
  GarbageBill,
  Landlord,
  MaintenanceComment,
  MaintenanceIssue,
  MpesaTransaction,
  Notice,
  NoticeDelivery,
  Payment,
  PlatformNotification,
  Property,
  PropertyUnit,
  SubscriptionInvoice,
  SubscriptionPayment,
  SuperAdmin,
  Tenant,
  TenantInvoice,
  WaterBill,
  WaterMeterReading
} from './store';

const schemaOptions = { strict: true, versionKey: false, timestamps: false } as const;
const identity = { id: { type: String, required: true, trim: true, unique: true, index: true } };
const loginOtpFields = {
  loginOtpChallengeHash: { type: String },
  loginOtpHash: { type: String },
  loginOtpExpiresAt: { type: String },
  loginOtpAttempts: { type: Number },
  loginOtpSentAt: { type: String }
};
const userRoles = ['super_admin', 'landlord', 'co_owner', 'caretaker', 'tenant'] as const;
const subscriptionPlans = ['free-trial', 'monthly', 'quarterly', 'yearly'] as const;
const transactionStatuses = ['pending', 'completed', 'failed', 'simulated'] as const;
const documentCategories = ['tenant-id', 'tenant-lease', 'property-photo', 'property-document', 'maintenance-photo'] as const;

const documentAssetSchema = new Schema<DocumentAsset>({
  id: { type: String, required: true, trim: true },
  landlordId: { type: String, required: true },
  entityType: { type: String, required: true, enum: ['tenant', 'property', 'maintenance'] },
  entityId: { type: String, required: true },
  category: { type: String, required: true, enum: documentCategories },
  filename: { type: String, required: true, trim: true },
  mimeType: { type: String, required: true, enum: ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'] },
  sizeBytes: { type: Number, required: true, min: 1 },
  storageProvider: { type: String, required: true, enum: ['local', 'cloudinary'] },
  storageKey: { type: String, required: true },
  uploadedById: { type: String, required: true },
  uploadedByRole: { type: String, required: true, enum: userRoles },
  uploadedAt: { type: String, required: true },
  ocrStatus: { type: String, enum: ['likely_id', 'manual_review', 'not_scanned'] },
  ocrConfidence: { type: Number, min: 0, max: 100 }
}, { ...schemaOptions, _id: false });

const superAdminSchema = new Schema<SuperAdmin>({
  ...identity,
  ...loginOtpFields,
  name: { type: String, required: true, trim: true },
  username: { type: String, required: true, trim: true, lowercase: true },
  email: { type: String, required: true, trim: true, lowercase: true },
  password: { type: String, required: true },
  role: { type: String, required: true, enum: ['super_admin'] },
  createdAt: { type: String, required: true },
  passwordResetTokenHash: { type: String },
  passwordResetExpiresAt: { type: String }
}, schemaOptions);
superAdminSchema.index({ email: 1 }, { unique: true });
superAdminSchema.index({ username: 1 }, { unique: true });

const mpesaConfigSchema = new Schema<NonNullable<Landlord['mpesaConfig']>>({
  shortcode: { type: String, required: true, trim: true },
  tillNumber: { type: String, trim: true },
  consumerKeyEncrypted: { type: String, required: true },
  consumerSecretEncrypted: { type: String, required: true },
  passkeyEncrypted: { type: String, required: true },
  callbackUrl: { type: String, required: true },
  environment: { type: String, required: true, enum: ['sandbox', 'production'] },
  transactionType: { type: String, enum: ['CustomerPayBillOnline', 'CustomerBuyGoodsOnline'], default: 'CustomerPayBillOnline' },
  enabled: { type: Boolean, required: true },
  updatedAt: { type: String, required: true }
}, { ...schemaOptions, _id: false });

const cardPaymentConfigSchema = new Schema<NonNullable<Landlord['cardPaymentConfig']>>({
  secretKeyEncrypted: { type: String, required: true },
  environment: { type: String, required: true, enum: ['sandbox', 'production'] },
  enabled: { type: Boolean, required: true },
  updatedAt: { type: String, required: true }
}, { ...schemaOptions, _id: false });

const landlordSchema = new Schema<Landlord>({
  ...identity,
  ...loginOtpFields,
  name: { type: String, required: true, trim: true },
  firstName: { type: String, trim: true },
  lastName: { type: String, trim: true },
  username: { type: String, trim: true, lowercase: true },
  email: { type: String, required: true, trim: true, lowercase: true },
  password: { type: String, required: true },
  role: { type: String, required: true, enum: ['landlord'] },
  accountStatus: { type: String, enum: ['active', 'deactivated', 'archived'], default: 'active' },
  createdAt: { type: String, required: true },
  trialEndsAt: { type: String, required: true },
  subscriptionStatus: { type: String, required: true, enum: ['trial', 'active', 'expired'] },
  plan: { type: String, required: true, enum: subscriptionPlans },
  subscriptionEndsAt: { type: String },
  passwordResetTokenHash: { type: String },
  passwordResetExpiresAt: { type: String },
  mpesaConfig: { type: mpesaConfigSchema },
  cardPaymentConfig: { type: cardPaymentConfigSchema }
}, schemaOptions);
landlordSchema.index({ email: 1 }, { unique: true });
landlordSchema.index({ username: 1 }, { unique: true, sparse: true });
landlordSchema.index({ subscriptionStatus: 1, subscriptionEndsAt: 1 });

const propertyUnitSchema = new Schema<PropertyUnit>({
  id: { type: String, required: true, trim: true },
  name: { type: String, required: true, trim: true },
  occupied: { type: Boolean, required: true },
  tenantId: { type: String },
  monthlyRent: { type: Number, required: true, min: 0 },
  waterRate: { type: Number, required: true, min: 0 },
  garbageFee: { type: Number, min: 0 }
}, { ...schemaOptions, _id: false });

const propertySchema = new Schema<Property>({
  ...identity,
  landlordId: { type: String, required: true, index: true },
  name: { type: String, required: true, trim: true },
  location: { type: String, required: true, trim: true },
  coOwnerIds: { type: [String], default: [] },
  caretakerId: { type: String },
  waterRate: { type: Number, min: 0 },
  agreementFee: { type: Number, min: 0 },
  garbageFee: { type: Number, min: 0 },
  createdAt: { type: String, required: true },
  units: { type: [propertyUnitSchema], required: true, default: [] },
  documents: { type: [documentAssetSchema] }
}, schemaOptions);
propertySchema.index({ landlordId: 1, name: 1 });
propertySchema.index({ 'units.id': 1 }, { unique: true, sparse: true });

const tenantSchema = new Schema<Tenant>({
  ...identity,
  ...loginOtpFields,
  landlordId: { type: String, required: true },
  propertyId: { type: String, required: true },
  unitId: { type: String, required: true },
  fullName: { type: String, required: true, trim: true },
  firstName: { type: String, trim: true },
  lastName: { type: String, trim: true },
  idNumber: { type: String, required: true, trim: true },
  phone: { type: String, required: true, trim: true },
  email: { type: String, required: true, trim: true, lowercase: true },
  username: { type: String, trim: true, lowercase: true },
  password: { type: String },
  role: { type: String, enum: ['tenant'] },
  rentDueDate: { type: String, required: true },
  leaseStart: { type: String, required: true },
  leaseEnd: { type: String, required: true },
  monthlyRent: { type: Number, required: true, min: 0 },
  balance: { type: Number, required: true },
  waterBalance: { type: Number, required: true },
  waterFirstBillingExempt: { type: Boolean },
  garbageBalance: { type: Number },
  depositAmount: { type: Number, min: 0 },
  depositBalance: { type: Number },
  agreementFeeAmount: { type: Number, min: 0 },
  agreementFeeBalance: { type: Number, min: 0 },
  agreementUploadDueAt: { type: String },
  agreementDocumentId: { type: String },
  leaseDocumentUrl: { type: String },
  documents: { type: [documentAssetSchema] },
  status: { type: String, enum: ['active', 'vacated'] },
  accountActive: { type: Boolean },
  profileComplete: { type: Boolean },
  idDocumentUrl: { type: String },
  identityVerificationStatus: { type: String, enum: ['pending_review', 'approved', 'rejected'] },
  identityVerificationDocumentId: { type: String },
  identityReviewedById: { type: String },
  identityReviewedAt: { type: String },
  nextOfKinFirstName: { type: String },
  nextOfKinLastName: { type: String },
  nextOfKinPhone: { type: String },
  nextOfKinIdNumber: { type: String },
  nextOfKinRelationship: { type: String },
  invitationTokenHash: { type: String },
  invitationExpiresAt: { type: String },
  passwordResetTokenHash: { type: String },
  passwordResetExpiresAt: { type: String },
  vacatedAt: { type: String },
  createdByRole: { type: String, required: true, enum: userRoles },
  createdAt: { type: String, required: true }
}, schemaOptions);
tenantSchema.index({ landlordId: 1, idNumber: 1 }, { unique: true });
tenantSchema.index({ landlordId: 1, propertyId: 1, unitId: 1, status: 1 });
tenantSchema.index({ email: 1 }, { sparse: true });
tenantSchema.index({ username: 1 }, { unique: true, sparse: true });
tenantSchema.index({ invitationTokenHash: 1 }, { sparse: true });
tenantSchema.index({ passwordResetTokenHash: 1 }, { sparse: true });

const caretakerSchema = new Schema<Caretaker>({
  ...identity,
  ...loginOtpFields,
  landlordId: { type: String, required: true },
  propertyId: { type: String },
  propertyIds: { type: [String] },
  firstName: { type: String, trim: true },
  lastName: { type: String, trim: true },
  fullName: { type: String, required: true, trim: true },
  phone: { type: String, required: true, trim: true },
  email: { type: String, required: true, trim: true, lowercase: true },
  username: { type: String, trim: true, lowercase: true },
  password: { type: String },
  invitationTokenHash: { type: String },
  invitationExpiresAt: { type: String },
  passwordResetTokenHash: { type: String },
  passwordResetExpiresAt: { type: String },
  profileCompleted: { type: Boolean },
  role: { type: String, required: true, enum: ['caretaker'] },
  createdAt: { type: String, required: true }
}, schemaOptions);
caretakerSchema.index({ landlordId: 1, propertyId: 1 });
caretakerSchema.index({ landlordId: 1, propertyIds: 1 });
caretakerSchema.index({ username: 1 }, { unique: true, sparse: true });
caretakerSchema.index({ invitationTokenHash: 1 }, { sparse: true });
caretakerSchema.index({ passwordResetTokenHash: 1 }, { sparse: true });

const coOwnerSchema = new Schema<CoOwner>({
  ...identity,
  ...loginOtpFields,
  landlordId: { type: String, required: true, index: true },
  name: { type: String, required: true, trim: true },
  email: { type: String, required: true, trim: true, lowercase: true },
  phone: { type: String, required: true, trim: true },
  username: { type: String, trim: true, lowercase: true },
  password: { type: String },
  role: { type: String, required: true, enum: ['co_owner'] },
  propertyIds: { type: [String], required: true, default: [] },
  createdAt: { type: String, required: true },
  profileCompleted: { type: Boolean, required: true, default: false },
  invitationTokenHash: { type: String },
  invitationExpiresAt: { type: String },
  passwordResetTokenHash: { type: String },
  passwordResetExpiresAt: { type: String }
}, schemaOptions);
coOwnerSchema.index({ email: 1 }, { unique: true });
coOwnerSchema.index({ username: 1 }, { unique: true, sparse: true });
coOwnerSchema.index({ invitationTokenHash: 1 }, { sparse: true });
coOwnerSchema.index({ passwordResetTokenHash: 1 }, { sparse: true });

const paymentSchema = new Schema<Payment>({
  ...identity,
  landlordId: { type: String, required: true },
  tenantId: { type: String, required: true },
  invoiceId: { type: String, index: true },
  amount: { type: Number, required: true, min: 0 },
  method: { type: String, required: true },
  reference: { type: String, required: true },
  receiptNumber: { type: String, required: true },
  category: { type: String, required: true, enum: ['rent', 'water', 'garbage', 'deposit', 'agreement'] },
  status: { type: String, enum: ['pending', 'completed', 'failed'] },
  provider: { type: String, enum: ['manual', 'mpesa', 'card'] },
  phone: { type: String },
  checkoutRequestId: { type: String },
  paidByTenantId: { type: String },
  paidByTenantName: { type: String },
  updatedByRole: { type: String, required: true, enum: userRoles },
  updatedByName: { type: String, required: true },
  createdAt: { type: String, required: true }
}, schemaOptions);
paymentSchema.index({ landlordId: 1, createdAt: -1 });
paymentSchema.index({ tenantId: 1, createdAt: -1 });
paymentSchema.index({ receiptNumber: 1 }, { sparse: true });
paymentSchema.index({ checkoutRequestId: 1 }, { sparse: true });

const ledgerEntrySchema = new Schema<LedgerEntry>({
  ...identity,
  landlordId: { type: String, required: true, index: true },
  tenantId: { type: String, required: true, index: true },
  invoiceId: { type: String, index: true },
  paymentId: { type: String, index: true },
  type: { type: String, required: true, enum: ['charge', 'payment', 'credit', 'adjustment', 'refund'] },
  category: { type: String, required: true, enum: ['rent', 'water', 'garbage', 'deposit', 'agreement', 'adjustment', 'penalty', 'credit'] },
  description: { type: String, required: true },
  debit: { type: Number, required: true, min: 0 },
  credit: { type: Number, required: true, min: 0 },
  balanceAfter: { type: Number, min: 0 },
  reference: { type: String },
  occurredAt: { type: String, required: true },
  createdAt: { type: String, required: true }
}, schemaOptions);
ledgerEntrySchema.index({ tenantId: 1, occurredAt: -1 });
ledgerEntrySchema.index({ landlordId: 1, tenantId: 1, category: 1 });

const tenantInvoiceLineSchema = new Schema({
  category: { type: String, required: true },
  description: { type: String, required: true },
  amount: { type: Number, required: true, min: 0 }
}, { ...schemaOptions, _id: false });
const tenantInvoiceSchema = new Schema<TenantInvoice>({
  ...identity,
  landlordId: { type: String, required: true, index: true },
  tenantId: { type: String, required: true, index: true },
  propertyId: { type: String, required: true },
  unitId: { type: String, required: true },
  number: { type: String, required: true, unique: true },
  month: { type: String, required: true },
  lines: { type: [tenantInvoiceLineSchema], required: true },
  total: { type: Number, required: true, min: 0 },
  amountPaid: { type: Number, required: true, min: 0, default: 0 },
  balanceDue: { type: Number, required: true, min: 0, default: 0 },
  dueDate: { type: String, required: true },
  status: { type: String, required: true, enum: ['issued', 'partially-paid', 'paid', 'void'] },
  createdAt: { type: String, required: true },
  paidAt: { type: String }
}, schemaOptions);
tenantInvoiceSchema.index({ landlordId: 1, tenantId: 1, month: 1 });

const waterBillSchema = new Schema<WaterBill>({
  ...identity,
  landlordId: { type: String, required: true },
  tenantId: { type: String, required: true },
  propertyId: { type: String, required: true },
  unitId: { type: String, required: true },
  month: { type: String, required: true },
  amount: { type: Number, required: true, min: 0 },
  status: { type: String, required: true, enum: ['pending', 'paid'] },
  amountPaid: { type: Number, min: 0 },
  previousReading: { type: Number, min: 0 },
  currentReading: { type: Number, min: 0 },
  consumption: { type: Number, min: 0 },
  rate: { type: Number, min: 0 },
  meterReadingId: { type: String },
  updatedByRole: { type: String, required: true, enum: userRoles },
  updatedByName: { type: String, required: true },
  createdAt: { type: String, required: true }
}, schemaOptions);
waterBillSchema.index({ tenantId: 1, month: 1 });
waterBillSchema.index({ landlordId: 1, propertyId: 1, month: 1 });

const garbageBillSchema = new Schema<GarbageBill>({
  ...identity,
  landlordId: { type: String, required: true },
  tenantId: { type: String, required: true },
  propertyId: { type: String, required: true },
  unitId: { type: String, required: true },
  month: { type: String, required: true },
  amount: { type: Number, required: true, min: 0 },
  amountPaid: { type: Number, min: 0 },
  status: { type: String, required: true, enum: ['pending', 'paid'] },
  updatedByRole: { type: String, required: true, enum: userRoles },
  updatedByName: { type: String, required: true },
  createdAt: { type: String, required: true }
}, schemaOptions);
garbageBillSchema.index({ tenantId: 1, month: 1 });
garbageBillSchema.index({ landlordId: 1, propertyId: 1, month: 1 });

const maintenanceCommentSchema = new Schema<MaintenanceComment>({
  id: { type: String, required: true },
  authorId: { type: String, required: true },
  authorRole: { type: String, required: true, enum: userRoles },
  authorName: { type: String, required: true },
  message: { type: String, required: true },
  createdAt: { type: String, required: true }
}, { ...schemaOptions, _id: false });

const maintenanceIssueSchema = new Schema<MaintenanceIssue>({
  ...identity,
  landlordId: { type: String, required: true },
  propertyId: { type: String, required: true },
  title: { type: String, required: true, trim: true },
  description: { type: String },
  status: { type: String, required: true, enum: ['open', 'in-progress', 'resolved'] },
  priority: { type: String, enum: ['low', 'medium', 'high', 'urgent'] },
  assignedCaretakerId: { type: String },
  tenantId: { type: String },
  comments: { type: [maintenanceCommentSchema] },
  documents: { type: [documentAssetSchema] },
  createdByRole: { type: String, required: true, enum: userRoles },
  createdByName: { type: String, required: true },
  createdAt: { type: String, required: true }
}, schemaOptions);
maintenanceIssueSchema.index({ propertyId: 1, status: 1, createdAt: -1 });
maintenanceIssueSchema.index({ landlordId: 1, assignedCaretakerId: 1 });

const noticeDeliverySchema = new Schema<NoticeDelivery>({
  tenantId: { type: String, required: true },
  status: { type: String, required: true, enum: ['pending', 'delivered', 'read'] },
  deliveredAt: { type: String },
  readAt: { type: String }
}, { ...schemaOptions, _id: false });

const noticeSchema = new Schema<Notice>({
  ...identity,
  landlordId: { type: String, required: true },
  propertyId: { type: String },
  title: { type: String, required: true, trim: true },
  message: { type: String, required: true },
  audience: { type: String, required: true, enum: ['tenants'] },
  targetTenantIds: { type: [String] },
  delivery: { type: [noticeDeliverySchema] },
  readByTenantIds: { type: [String] },
  eventKey: { type: String, index: true, sparse: true },
  notificationType: { type: String, enum: ['manual', 'rent-due', 'rent-overdue', 'lease-expiry'] },
  channels: { type: [String], enum: ['in-app', 'email', 'sms', 'whatsapp'] },
  deliveryStatus: { type: Schema.Types.Mixed },
  createdByRole: { type: String, required: true, enum: userRoles },
  createdByName: { type: String, required: true },
  createdAt: { type: String, required: true }
}, schemaOptions);
noticeSchema.index({ landlordId: 1, createdAt: -1 });
noticeSchema.index({ targetTenantIds: 1, createdAt: -1 });

const platformNotificationSchema = new Schema<PlatformNotification>({
  ...identity,
  type: { type: String, required: true, enum: ['landlord-signup', 'property-created'] },
  title: { type: String, required: true, trim: true },
  message: { type: String, required: true },
  landlordId: { type: String, required: true, index: true },
  landlordName: { type: String, required: true, trim: true },
  landlordEmail: { type: String, required: true, trim: true, lowercase: true },
  propertyId: { type: String },
  propertyName: { type: String, trim: true },
  unitCount: { type: Number, min: 0 },
  emailStatus: { type: String, required: true, enum: ['pending', 'sent', 'partial', 'failed', 'skipped'] },
  createdAt: { type: String, required: true }
}, schemaOptions);
platformNotificationSchema.index({ createdAt: -1 });

const waterMeterReadingSchema = new Schema<WaterMeterReading>({
  ...identity,
  landlordId: { type: String, required: true },
  tenantId: { type: String, required: true },
  propertyId: { type: String, required: true },
  unitId: { type: String, required: true },
  month: { type: String, required: true },
  previousReading: { type: Number, required: true, min: 0 },
  currentReading: { type: Number, required: true, min: 0 },
  consumption: { type: Number, required: true, min: 0 },
  rate: { type: Number, required: true, min: 0 },
  amount: { type: Number, required: true, min: 0 },
  recordedByRole: { type: String, required: true, enum: userRoles },
  recordedByName: { type: String, required: true },
  createdAt: { type: String, required: true }
}, schemaOptions);
waterMeterReadingSchema.index({ tenantId: 1, month: 1 });
waterMeterReadingSchema.index({ propertyId: 1, unitId: 1, month: 1 });

const auditLogSchema = new Schema<AuditLog>({
  ...identity,
  landlordId: { type: String, required: true },
  actorId: { type: String, required: true },
  actorRole: { type: String, required: true, enum: userRoles },
  actorName: { type: String, required: true },
  action: { type: String, required: true },
  entityType: { type: String, required: true },
  entityId: { type: String, required: true },
  details: { type: String },
  createdAt: { type: String, required: true }
}, schemaOptions);
auditLogSchema.index({ landlordId: 1, createdAt: -1 });
auditLogSchema.index({ entityType: 1, entityId: 1, createdAt: -1 });

const mpesaTransactionSchema = new Schema<MpesaTransaction>({
  ...identity,
  landlordId: { type: String, required: true },
  tenantId: { type: String },
  paidByTenantId: { type: String },
  paidByTenantName: { type: String },
  purpose: { type: String, required: true, enum: ['rent', 'water', 'garbage', 'deposit', 'agreement', 'arrears', 'subscription'] },
  plan: { type: String, enum: subscriptionPlans },
  amount: { type: Number, required: true, min: 0 },
  phone: { type: String, required: true, trim: true },
  initiatedById: { type: String, required: true },
  initiatedByRole: { type: String, required: true, enum: ['landlord', 'caretaker', 'tenant'] },
  initiatedByName: { type: String, required: true },
  merchantRequestId: { type: String },
  checkoutRequestId: { type: String },
  receiptNumber: { type: String },
  status: { type: String, required: true, enum: transactionStatuses },
  resultDescription: { type: String },
  createdAt: { type: String, required: true },
  completedAt: { type: String }
}, schemaOptions);
mpesaTransactionSchema.index({ landlordId: 1, createdAt: -1 });
mpesaTransactionSchema.index({ checkoutRequestId: 1 }, { unique: true, sparse: true });
mpesaTransactionSchema.index({ merchantRequestId: 1 }, { sparse: true });
mpesaTransactionSchema.index({ receiptNumber: 1 }, { sparse: true });

const cardPaymentTransactionSchema = new Schema<CardPaymentTransaction>({
  ...identity,
  landlordId: { type: String, required: true },
  tenantId: { type: String, required: true },
  paidByTenantId: { type: String },
  paidByTenantName: { type: String },
  purpose: { type: String, required: true, enum: ['rent', 'water', 'garbage', 'deposit', 'agreement', 'arrears'] },
  amount: { type: Number, required: true, min: 0 },
  txRef: { type: String, required: true },
  providerTransactionId: { type: String },
  status: { type: String, required: true, enum: ['pending', 'completed', 'failed'] },
  initiatedById: { type: String, required: true },
  initiatedByRole: { type: String, required: true, enum: ['landlord', 'co_owner', 'caretaker', 'tenant'] },
  initiatedByName: { type: String, required: true },
  resultDescription: { type: String },
  createdAt: { type: String, required: true },
  completedAt: { type: String }
}, schemaOptions);
cardPaymentTransactionSchema.index({ landlordId: 1, createdAt: -1 });
cardPaymentTransactionSchema.index({ txRef: 1 }, { unique: true });

const subscriptionPaymentSchema = new Schema<SubscriptionPayment>({
  ...identity,
  landlordId: { type: String, required: true },
  plan: { type: String, required: true, enum: ['monthly', 'quarterly', 'yearly'] },
  amount: { type: Number, required: true, min: 0 },
  phone: { type: String, required: true, trim: true },
  provider: { type: String, required: true, enum: ['mpesa'] },
  status: { type: String, required: true, enum: transactionStatuses },
  transactionId: { type: String, required: true },
  invoiceId: { type: String, required: true },
  createdAt: { type: String, required: true }
}, schemaOptions);
subscriptionPaymentSchema.index({ transactionId: 1 }, { unique: true });
subscriptionPaymentSchema.index({ invoiceId: 1 }, { unique: true });
subscriptionPaymentSchema.index({ landlordId: 1, createdAt: -1 });

const subscriptionInvoiceSchema = new Schema<SubscriptionInvoice>({
  ...identity,
  landlordId: { type: String, required: true },
  paymentId: { type: String, required: true },
  plan: { type: String, required: true, enum: ['monthly', 'quarterly', 'yearly'] },
  amount: { type: Number, required: true, min: 0 },
  currency: { type: String, required: true, enum: ['KES'] },
  status: { type: String, required: true, enum: ['issued', 'paid', 'failed', 'void'] },
  createdAt: { type: String, required: true },
  paidAt: { type: String },
  receiptNumber: { type: String }
}, schemaOptions);
subscriptionInvoiceSchema.index({ paymentId: 1 }, { unique: true });
subscriptionInvoiceSchema.index({ landlordId: 1, createdAt: -1 });
subscriptionInvoiceSchema.index({ receiptNumber: 1 }, { sparse: true });

export const SuperAdminModel = models.RentflowSuperAdmin || model<SuperAdmin>('RentflowSuperAdmin', superAdminSchema, 'superAdmins');
export const LandlordModel = models.RentflowLandlord || model<Landlord>('RentflowLandlord', landlordSchema, 'landlords');
export const CoOwnerModel = models.RentflowCoOwner || model<CoOwner>('RentflowCoOwner', coOwnerSchema, 'coOwners');
export const PropertyModel = models.RentflowProperty || model<Property>('RentflowProperty', propertySchema, 'properties');
export const TenantModel = models.RentflowTenant || model<Tenant>('RentflowTenant', tenantSchema, 'tenants');
export const CaretakerModel = models.RentflowCaretaker || model<Caretaker>('RentflowCaretaker', caretakerSchema, 'caretakers');
export const PaymentModel = models.RentflowPayment || model<Payment>('RentflowPayment', paymentSchema, 'payments');
export const LedgerEntryModel = models.RentflowLedgerEntry || model<LedgerEntry>('RentflowLedgerEntry', ledgerEntrySchema, 'ledgerEntries');
export const TenantInvoiceModel = models.RentflowTenantInvoice || model<TenantInvoice>('RentflowTenantInvoice', tenantInvoiceSchema, 'tenantInvoices');
export const WaterBillModel = models.RentflowWaterBill || model<WaterBill>('RentflowWaterBill', waterBillSchema, 'waterBills');
export const GarbageBillModel = models.RentflowGarbageBill || model<GarbageBill>('RentflowGarbageBill', garbageBillSchema, 'garbageBills');
export const MaintenanceIssueModel = models.RentflowMaintenanceIssue || model<MaintenanceIssue>('RentflowMaintenanceIssue', maintenanceIssueSchema, 'maintenanceIssues');
export const NoticeModel = models.RentflowNotice || model<Notice>('RentflowNotice', noticeSchema, 'notices');
export const PlatformNotificationModel = models.RentflowPlatformNotification || model<PlatformNotification>('RentflowPlatformNotification', platformNotificationSchema, 'platformNotifications');
export const WaterMeterReadingModel = models.RentflowWaterMeterReading || model<WaterMeterReading>('RentflowWaterMeterReading', waterMeterReadingSchema, 'waterMeterReadings');
export const AuditLogModel = models.RentflowAuditLog || model<AuditLog>('RentflowAuditLog', auditLogSchema, 'auditLogs');
export const MpesaTransactionModel = models.RentflowMpesaTransaction || model<MpesaTransaction>('RentflowMpesaTransaction', mpesaTransactionSchema, 'mpesaTransactions');
export const CardPaymentTransactionModel = models.RentflowCardPaymentTransaction || model<CardPaymentTransaction>('RentflowCardPaymentTransaction', cardPaymentTransactionSchema, 'cardPaymentTransactions');
export const SubscriptionPaymentModel = models.RentflowSubscriptionPayment || model<SubscriptionPayment>('RentflowSubscriptionPayment', subscriptionPaymentSchema, 'subscriptionPayments');
export const SubscriptionInvoiceModel = models.RentflowSubscriptionInvoice || model<SubscriptionInvoice>('RentflowSubscriptionInvoice', subscriptionInvoiceSchema, 'subscriptionInvoices');
