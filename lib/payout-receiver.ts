export function payoutNamesMatch(receiverName: unknown, holderName: unknown): boolean {
  const normalize = (value: unknown) => typeof value === 'string'
    ? value.normalize('NFKC').replace(/[\u0640\u064b-\u065f\u0670]/g, '').trim().replace(/\s+/g, ' ').toLowerCase() : ''
  const receiver = normalize(receiverName)
  return !!receiver && receiver === normalize(holderName)
}
