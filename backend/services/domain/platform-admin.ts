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
