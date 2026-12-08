import { WalletCreate } from "@/components/wallet-create"
import { PayoutWalletRegistration } from "@/components/payout-wallet-registration"

export default function WalletCreatePage({ searchParams }: { searchParams: { payout?: string } }) {
  const payoutId = searchParams.payout
  const fromPayout = payoutId !== undefined
  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-3xl font-bold tracking-tight">إنشاء محفظة</h2>
        <p className="text-muted-foreground">{fromPayout ? "إنشاء محفظة للمستلم بعد صرف الحوالة" : "إنشاء محفظة جديدة للعميل"}</p>
      </div>
      {fromPayout ? <PayoutWalletRegistration transactionId={payoutId || ""} /> : <WalletCreate />}
    </div>
  )
}
