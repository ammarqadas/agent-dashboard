"use client"

import { useEffect, useState } from "react"
import { useRouter, usePathname } from "next/navigation"
import { Button } from "@/components/ui/button"
import { apiClient } from "@/lib/api"
import { SidebarNav } from "@/components/dashboard/sidebar-nav"
import { Sheet, SheetContent, SheetTrigger } from "@/components/ui/sheet"
import { Toaster } from "sonner"
import { Menu, LogOut, User } from "lucide-react"
import { AgentPageAccess, AgentPermissionsProvider } from "@/components/agent-permissions"
import { readAgentPermissions, type AgentPermissions } from "@/lib/agent-permissions"

// Route titles mapping
const routeTitles: Record<string, string> = {
  "/dashboard": "لوحة التحكم",
  "/dashboard/wallet-search": "تفعيل حساب محفظة",
  "/dashboard/wallet": "تفاصيل المحفظة",
  "/dashboard/deposit": "ايداع نقدي",
  "/dashboard/bank-deposit": "إيداع بنكي",
  "/dashboard/cashout-codes": "قائمة أكواد السحب",
  "/dashboard/cashout-codes/search": "بحث عن كود سحب",
  "/dashboard/cashout-codes/create": "إنشاء كود سحب",
  "/dashboard/wallet-create": "إنشاء محفظة جديدة",
  "/dashboard/transactions": "كشف حساب",
  "/dashboard/remittance-search": "بحث ودفع حوالة",
  "/dashboard/account": "حسابي",
}

export default function DashboardLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const router = useRouter()
  const pathname = usePathname()
  const [agentName, setAgentName] = useState<string>("")
  const [sheetOpen, setSheetOpen] = useState(false)
  const [permissions, setPermissions] = useState<AgentPermissions | null>(null)
  const [permissionError, setPermissionError] = useState(false)
  const [permissionRefresh, setPermissionRefresh] = useState(0)

  useEffect(() => {
    let cancelled = false
    let refreshing = false
    const refreshPermissions = async () => {
      if (refreshing) return
      refreshing = true
      try {
        const session = await apiClient.getSession()
        if (cancelled) return
        if (!session.authenticated) {
          setPermissions({})
          router.replace('/')
          return
        }
        const response = await apiClient.getAgentPermissions()
        if (cancelled) return
        if (response.httpStatus === 401 || response.httpStatus === 403) {
          setPermissions({})
          await apiClient.logout()
          if (!cancelled) router.replace('/')
          return
        }
        const profile = response.user
        if (!response.success || !profile?.id) throw new Error('Permissions unavailable')
        setAgentName(profile.name || 'وكيل')
        setPermissions(readAgentPermissions(profile))
        setPermissionError(false)
        // Keep other login metadata (network choices, account display) only for this agent.
        try {
          const stored = JSON.parse(sessionStorage.getItem('agentUser') || '{}')
          sessionStorage.setItem('agentUser', JSON.stringify(String(stored?.id) === String(profile.id)
            ? { ...stored, ...profile } : profile))
        } catch { /* Server permissions remain authoritative if browser storage is unavailable. */ }
      } catch {
        if (cancelled) return
        setPermissionError(true)
        setPermissions(current => current ?? {})
      } finally {
        refreshing = false
      }
    }
    const onFocus = () => { void refreshPermissions() }
    const onVisibility = () => { if (document.visibilityState === 'visible') void refreshPermissions() }
    void refreshPermissions()
    window.addEventListener('focus', onFocus)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      cancelled = true
      window.removeEventListener('focus', onFocus)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [router, pathname, permissionRefresh])

  const handleLogout = async () => {
    await apiClient.logout()
    router.replace("/")
  }

  // Get current page title (prefer exact match first)
  const currentTitle = Object.entries(routeTitles).find(([path]) => 
    pathname === path
  )?.[1] 
  || Object.entries(routeTitles)
    .sort(([a], [b]) => b.length - a.length) // longer paths first
    .find(([path]) => path !== "/dashboard" && pathname?.startsWith(path))?.[1]
  || "لوحة الوكيل"

  return (
    <AgentPermissionsProvider value={permissions}>
    <div className="min-h-screen bg-background">
      <div className="flex min-h-screen w-full">
        {/* Desktop sidebar */}
        <aside className="hidden w-72 border-l bg-card md:flex md:flex-col shadow-sm print:hidden">
          <SidebarNav className="h-full" />
        </aside>

        {/* Main content */}
        <div className="flex min-w-0 flex-1 flex-col">
          {/* Header */}
          <header className="sticky top-0 z-40 border-b bg-card/95 backdrop-blur supports-[backdrop-filter]:bg-card/80 print:hidden">
            <div className="flex h-16 items-center gap-4 px-4 md:px-6">
              {/* Mobile sidebar toggle */}
              <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
                <SheetTrigger asChild>
                  <Button variant="ghost" size="icon" className="md:hidden shrink-0">
                    <Menu className="h-5 w-5" />
                    <span className="sr-only">القائمة</span>
                  </Button>
                </SheetTrigger>
                <SheetContent side="right" className="p-0 w-72">
                  <SidebarNav className="h-full" onNavigate={() => setSheetOpen(false)} />
                </SheetContent>
              </Sheet>

              {/* Page title */}
              <div className="flex-1 min-w-0">
                <h1 className="text-lg font-bold truncate">{currentTitle}</h1>
              </div>

              {/* User info & Logout */}
              <div className="flex items-center gap-3">
                <div className="hidden sm:flex items-center gap-2 text-sm">
                  <div className="flex h-8 w-8 items-center justify-center rounded-full bg-primary/10 text-primary">
                    <User className="h-4 w-4" />
                  </div>
                  <span className="font-medium">{agentName}</span>
                </div>
                
                <Button 
                  variant="outline" 
                  size="sm" 
                  onClick={handleLogout} 
                  className="gap-2 border-destructive/30 text-destructive hover:bg-destructive hover:text-destructive-foreground"
                >
                  <LogOut className="h-4 w-4" />
                  <span className="hidden sm:inline">خروج</span>
                </Button>
              </div>
            </div>
          </header>

          {/* Main content area */}
          <main className="flex-1 py-4 px-2 md:py-6 md:px-3 lg:py-8 lg:px-4 print:p-0">
            <div className="mx-auto max-w-full">
              {permissionError && <div role="alert" className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-card p-3 text-sm">
                <p>تعذر تحديث صلاحيات الحساب من الخادم. تحقق من الاتصال وأعد المحاولة.</p>
                <Button type="button" size="sm" variant="outline" onClick={() => setPermissionRefresh(value => value + 1)}>تحديث الصلاحيات</Button>
              </div>}
              <AgentPageAccess>{children}</AgentPageAccess>
            </div>
          </main>
        </div>
      </div>
      <Toaster position="top-left" richColors closeButton dir="rtl" />
    </div>
    </AgentPermissionsProvider>
  )
}
