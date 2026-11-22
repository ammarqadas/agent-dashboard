export type LinkedIdentityAttachmentFile = { slot: string; status: string }

export type LinkedIdentityAttachment = {
  holderFullName?: string
  id: string
  identityId?: string
  attachmentType: 'national' | 'passport' | 'business_license'
  number: string | null
  issueDate: string | null
  expiryDate: string | null
  issuePlace: string | null
  files: LinkedIdentityAttachmentFile[]
  createdAt?: string
  status?: 'pending' | 'verified' | 'rejected' | 'superseded'
}

export type LinkedIdentity = {
  id: string
  fullName: string
  mobile?: string
  address?: string | null
  dateOfBirth?: string | null
  gender?: 'male' | 'female' | null
  status?: 'pending' | 'verified' | 'rejected'
  documentRef?: string | null
  attachments?: LinkedIdentityAttachment[]
  linkedDocument?: LinkedIdentityAttachment | null
}

/** Never infer the current document from attachment order or matching names. */
export function linkedIdentityDocument(identity?: LinkedIdentity | null): LinkedIdentityAttachment | null {
  if (!identity?.documentRef) return null
  const document = identity.linkedDocument
  return document &&
    document.id === identity.documentRef &&
    (!document.identityId || document.identityId === identity.id) &&
    (document.attachmentType === 'national' || document.attachmentType === 'passport') &&
    document.status !== 'rejected' && document.status !== 'superseded'
    ? document : null
}

/** Keep only the explicitly assigned document in dashboard state. */
export function linkedIdentityOnly(identity: LinkedIdentity): LinkedIdentity {
  const document = linkedIdentityDocument(identity)
  return { ...identity, linkedDocument: document, attachments: [] }
}

export function walletIdentityImageBase(identityRef?: string | number | null, version?: number): string | undefined {
  if (!identityRef) return undefined
  const base = `/api/proxy/agent/identities/${encodeURIComponent(String(identityRef))}/document-image`
  return version === undefined ? base : `${base}?version=${version}`
}
