export type UserRole = 'super_admin' | 'landlord' | 'co_owner' | 'caretaker' | 'tenant'
export type PaymentCategory = 'rent' | 'water' | 'garbage' | 'deposit' | 'agreement'
export type HttpMethod = 'POST' | 'PUT' | 'PATCH' | 'DELETE'

export type Access = {
  status: 'trial' | 'active' | 'expired'
  locked: boolean
  daysLeft: number
  prompt: string
}

export type CurrentUser = {
  id: string
  name: string
  role: UserRole
  landlordId: string
  propertyId?: string
  propertyIds?: string[]
  profileComplete?: boolean
  agreementUploadDueAt?: string
  agreementUploaded?: boolean
  agreementUploadRequired?: boolean
  identityVerificationStatus?: 'pending_review' | 'approved' | 'rejected'
}

export type PropertyUnit = {
  id: string
  name: string
  occupied: boolean
  tenantId?: string
  monthlyRent: number
  waterRate: number
  garbageFee: number
}

export type CoOwner = {
  id: string
  name: string
  email: string
  phone: string
  profileCompleted: boolean
}

export type Property = {
  id: string
  name: string
  location: string
  coOwners?: CoOwner[]
  caretakerId?: string
  waterRate?: number
  agreementFee?: number
  garbageFee?: number
  units: PropertyUnit[]
}

export type Tenant = {
  id: string
  propertyId: string
  unitId: string
  fullName: string
  firstName?: string
  lastName?: string
  username?: string
  idNumber: string
  phone: string
  email: string
  monthlyRent: number
  balance: number
  unsettledRentMonths?: Array<{ month: string; amount: number }>
  waterBalance: number
  garbageBalance: number
  depositAmount: number
  depositBalance: number
  agreementFeeAmount?: number
  agreementFeeBalance?: number
  agreementUploadDueAt?: string
  agreementDocumentId?: string
  rentDueDate: string
  leaseStart: string
  leaseEnd: string
  leaseDocumentUrl?: string
  status: 'active' | 'vacated'
  accountActive?: boolean
  vacatedAt?: string
  profileComplete?: boolean
  identityVerificationStatus?: 'pending_review' | 'approved' | 'rejected'
  identityVerificationDocumentId?: string
  identityReviewedById?: string
  identityReviewedAt?: string
  documents?: Array<{
    id: string
    category: 'tenant-id' | 'tenant-lease' | 'property-photo' | 'property-document' | 'maintenance-photo'
    filename: string
    uploadedAt: string
    ocrStatus?: 'likely_id' | 'manual_review' | 'not_scanned'
    ocrConfidence?: number
  }>
  nextOfKinFirstName?: string
  nextOfKinLastName?: string
  nextOfKinPhone?: string
  nextOfKinIdNumber?: string
  nextOfKinRelationship?: string
}

export type Caretaker = {
  id: string
  firstName?: string
  lastName?: string
  username?: string
  fullName: string
  propertyId?: string
  propertyIds?: string[]
  phone: string
  email: string
}

export type Payment = {
  id: string
  tenantId: string
  amount: number
  category: PaymentCategory
  receiptNumber: string
  method: string
  reference: string
  provider?: 'manual' | 'mpesa' | 'card'
  status?: 'pending' | 'completed' | 'failed'
  createdAt: string
}

export type WaterBill = {
  id: string
  tenantId: string
  amount: number
  amountPaid?: number
  month: string
  status: 'pending' | 'paid'
  previousReading?: number
  currentReading?: number
  consumption?: number
  rate?: number
  createdAt: string
}

export type GarbageBill = {
  id: string
  tenantId: string
  amount: number
  amountPaid?: number
  month: string
  status: 'pending' | 'paid'
  createdAt: string
}

export type LedgerEntry = {
  id: string
  tenantId: string
  invoiceId?: string
  paymentId?: string
  type: string
  category: string
  description: string
  debit: number
  credit: number
  occurredAt: string
}

export type TenantInvoice = {
  id: string
  tenantId: string
  number: string
  month: string
  lines: Array<{ category: string; description: string; amount: number }>
  total: number
  amountPaid?: number
  balanceDue?: number
  dueDate: string
  status: string
  createdAt: string
}

export type MaintenanceIssue = {
  id: string
  propertyId: string
  tenantId?: string
  title: string
  description?: string
  priority: 'low' | 'medium' | 'high' | 'urgent'
  status: 'open' | 'in-progress' | 'resolved'
  assignedCaretakerId?: string
  createdByName: string
  createdAt: string
  comments: Array<{
    id: string
    authorName: string
    authorRole: UserRole
    message: string
    createdAt: string
  }>
}

export type Notice = {
  id: string
  propertyId?: string
  title: string
  message: string
  createdByName: string
  createdAt: string
  read?: boolean
  readByTenantIds?: string[]
}

export type Workspace = {
  currentUser: CurrentUser
  landlord: { id: string; name: string; email: string; username?: string; plan: string; access: Access; trialEndsAt?: string; subscriptionEndsAt?: string; mpesa?: { configured: boolean; enabled: boolean; shortcode?: string; tillNumber?: string; callbackUrl?: string; environment?: string; transactionType?: 'CustomerPayBillOnline' | 'CustomerBuyGoodsOnline' }; cardPayments?: { configured: boolean; enabled: boolean; environment?: string } }
  paymentMethods: { mpesa: boolean; card: boolean }
  access: Access
  summary: {
    properties: number
    units: number
    occupiedUnits: number
    occupancyRate: number
    tenants: number
    caretakers: number
    totalIncome: number
    monthlyCollection: number
    arrears: number
    rentOutstanding: number
    waterOutstanding: number
    garbageOutstanding: number
    openMaintenance: number
    depositsHeld: number
  }

  properties: Property[]
  tenants: Tenant[]
  caretakers: Caretaker[]
  payments: Payment[]
  ledgerEntries: LedgerEntry[]
  tenantInvoices: TenantInvoice[]
  waterBills: WaterBill[]
  garbageBills: GarbageBill[]
  waterMeterReadings: Array<{
    id: string
    tenantId: string
    month: string
    previousReading: number
    currentReading: number
    consumption: number
    rate: number
    amount: number
  }>
  maintenanceIssues: MaintenanceIssue[]
  notices: Notice[]
  auditLogs: Array<{
    id: string
    actorName: string
    actorRole: UserRole
    action: string
    entityType: string
    details?: string
    createdAt: string
  }>
  subscriptionPayments: Array<{
    id: string
    plan: string
    amount: number
    status: string
    createdAt: string
  }>
  subscriptionPricing?: {
    properties: Array<{
      propertyId: string
      propertyName: string
      unitCount: number
      tier: 'free' | 'basic' | 'standard' | 'premium' | 'enterprise'
      tierLabel: string
      monthlyAmount: number | null
    }>
    subtotal: number
    discountPercent: 0 | 10
    discountAmount: number | null
    total: number | null
    requiresEnterpriseQuote: boolean
    enterpriseContact: { phone: string; email: string }
  }
  plans: Array<{ id: 'monthly'; label: string; amount: number; durationDays: number }>
  paymentProvider: { mode: string; configured: boolean; currency: string }
  subscriptionPayment?: { accountNumber: string; shortcode: string; tillNumber: string; transactionType: 'CustomerPayBillOnline' | 'CustomerBuyGoodsOnline'; environment: 'sandbox' | 'production'; stkPushAvailable: boolean; lastMonthRentCollected: number }
}

export type PlatformWorkspace = {
  currentUser: { id: string; name: string; role: 'super_admin'; landlordId: 'platform' }
  platform: { name: string; access: Access }
  summary: {
    landlords: number
    activeLandlords: number
    tenants: number
    properties: number
    units: number
    occupiedUnits: number
    vacantUnits: number
    occupancyRate: number
    collections: number
    subscriptions: number
    monthlyExpectedIncome: number
    openMaintenance: number
  }
  landlords: Array<{
    id: string
    name: string
    email: string
    username?: string
    accountStatus: 'active' | 'deactivated' | 'archived'
    plan: string
    subscriptionStatus: string
    createdAt: string
    properties: number
    tenants: number
    units: number
    subscriptionPricing?: {
      properties: Array<{
        propertyId: string
        propertyName: string
        unitCount: number
        tier: 'free' | 'basic' | 'standard' | 'premium' | 'enterprise'
        tierLabel: string
        monthlyAmount: number | null
      }>
      subtotal: number
      discountPercent: 0 | 10
      discountAmount: number | null
      total: number | null
      requiresEnterpriseQuote: boolean
    }
  }>
  subscriptionPayments: Array<{ id: string; landlordId: string; plan: string; amount: number; status: string; createdAt: string }>
  notifications?: Array<{
    id: string
    type: 'landlord-signup' | 'property-created'
    title: string
    message: string
    landlordName: string
    landlordEmail: string
    propertyName?: string
    unitCount?: number
    emailStatus: 'pending' | 'sent' | 'partial' | 'failed' | 'skipped'
    createdAt: string
  }>
  recentActivity: Array<{ id: string; actorName: string; actorRole: UserRole; action: string; entityType: string; details?: string; createdAt: string }>
}

export type WorkspaceAction = (
  path: string,
  body?: Record<string, unknown>,
  method?: HttpMethod,
) => Promise<boolean>

export type DownloadAction = (path: string, filename: string) => Promise<void>
