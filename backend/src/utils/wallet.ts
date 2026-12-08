import { ethers } from 'ethers';

/** 20-byte hex address. Mixed-case values must be valid EIP-55 checksums. */
const ETH_ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;

/**
 * Return the EIP-55 checksum form, or null when the value is not a 20-byte address.
 * All-lowercase and all-uppercase hex are accepted. A bad mixed-case checksum is rejected.
 */
export function normalizeWallet(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!ETH_ADDRESS_RE.test(trimmed)) return null;
  try {
    return ethers.getAddress(trimmed);
  } catch {
    return null;
  }
}
