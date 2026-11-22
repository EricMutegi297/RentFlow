import { DatabaseShape, Landlord } from '../../models/store';

export type PlatformLandlordStatus = NonNullable<Landlord['accountStatus']>;
export type PlatformLandlordProfile = { name: string; email: string; username: string };

export function updatePlatformLandlord(
  db: DatabaseShape,
  landlordId: string,
  profile: PlatformLandlordProfile
): { landlord: Landlord; loginIdentifierChanged: boolean } | { error: 'not-found' | 'email-in-use' | 'username-in-use' } {
  const landlord = db.landlords.find((item) => item.id === landlordId);
  if (!landlord) return { error: 'not-found' };

  const accounts = [...db.superAdmins, ...db.landlords, ...db.coOwners, ...db.caretakers, ...db.tenants];
  if (accounts.some((account) => account.id !== landlord.id && account.email.toLowerCase() === profile.email.toLowerCase())) {
    return { error: 'email-in-use' };
  }
  if (accounts.some((account) => account.id !== landlord.id && account.username?.toLowerCase() === profile.username.toLowerCase())) {
    return { error: 'username-in-use' };
  }

  const emailChanged = landlord.email.toLowerCase() !== profile.email.toLowerCase();
  const usernameChanged = landlord.username?.toLowerCase() !== profile.username.toLowerCase();
  landlord.name = profile.name;
  landlord.email = profile.email.toLowerCase();
  landlord.username = profile.username.toLowerCase();
  return { landlord, loginIdentifierChanged: emailChanged || usernameChanged };
}

export function setPlatformLandlordStatus(
  db: DatabaseShape,
  landlordId: string,
  status: PlatformLandlordStatus
) {
  const landlord = db.landlords.find((item) => item.id === landlordId);
  if (!landlord) return null;
  landlord.accountStatus = status;
  return landlord;
}

export function deletePlatformLandlord(
  db: DatabaseShape,
  landlordId: string,
  confirmedUsername: string
): { landlord: Landlord; documents: NonNullable<DatabaseShape['properties'][number]['documents']> } | { error: 'not-found' | 'not-deletable' | 'username-mismatch' } {
  const landlord = db.landlords.find((item) => item.id === landlordId);
  if (!landlord) return { error: 'not-found' };
  if (landlord.accountStatus !== 'archived' && landlord.accountStatus !== 'deactivated') {
    return { error: 'not-deletable' };
  }
  if (!landlord.username || landlord.username.trim().toLowerCase() !== confirmedUsername.trim().toLowerCase()) {
    return { error: 'username-mismatch' };
  }

  const documents = [
    ...db.properties.filter((item) => item.landlordId === landlordId).flatMap((item) => item.documents || []),
    ...db.tenants.filter((item) => item.landlordId === landlordId).flatMap((item) => item.documents || []),
    ...db.maintenanceIssues.filter((item) => item.landlordId === landlordId).flatMap((item) => item.documents || [])
  ];
  const removeOwnedRecords = <T extends { landlordId: string }>(records: T[]) =>
    records.filter((item) => item.landlordId !== landlordId);

  db.landlords = db.landlords.filter((item) => item.id !== landlordId);
  db.coOwners = removeOwnedRecords(db.coOwners);
  db.properties = removeOwnedRecords(db.properties);
  db.tenants = removeOwnedRecords(db.tenants);
  db.caretakers = removeOwnedRecords(db.caretakers);
  db.payments = removeOwnedRecords(db.payments);
  db.ledgerEntries = removeOwnedRecords(db.ledgerEntries || []);
  db.tenantInvoices = removeOwnedRecords(db.tenantInvoices || []);
  db.waterBills = removeOwnedRecords(db.waterBills);
  db.garbageBills = removeOwnedRecords(db.garbageBills);
  db.maintenanceIssues = removeOwnedRecords(db.maintenanceIssues);
  db.notices = removeOwnedRecords(db.notices);
  db.waterMeterReadings = removeOwnedRecords(db.waterMeterReadings);
  db.auditLogs = db.auditLogs.filter((item) => item.landlordId !== landlordId && item.entityId !== landlordId);
  db.mpesaTransactions = removeOwnedRecords(db.mpesaTransactions);
  db.cardPaymentTransactions = removeOwnedRecords(db.cardPaymentTransactions || []);
  db.subscriptionPayments = removeOwnedRecords(db.subscriptionPayments);
  db.subscriptionInvoices = removeOwnedRecords(db.subscriptionInvoices);

  return { landlord, documents };
}
