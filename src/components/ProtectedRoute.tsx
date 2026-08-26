import { Navigate, Outlet } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuItem,
  SidebarMenuSkeleton,
  SidebarProvider,
} from "./ui/sidebar";
import { Skeleton } from "./ui/skeleton";

function AppSkeleton() {
  return (
    <SidebarProvider>
      <Sidebar>
        <SidebarHeader className="border-b border-sidebar-border">
          <div className="flex items-center gap-2.5 px-2 py-1">
            <Skeleton className="size-8 rounded-lg" />
            <Skeleton className="h-5 w-16" />
          </div>
        </SidebarHeader>
        <SidebarContent>
          <div className="p-2">
            <SidebarMenu>
              <SidebarMenuItem>
                <SidebarMenuSkeleton showIcon />
              </SidebarMenuItem>
              <SidebarMenuItem>
                <SidebarMenuSkeleton showIcon />
              </SidebarMenuItem>
            </SidebarMenu>
          </div>
        </SidebarContent>
        <SidebarFooter className="border-t border-sidebar-border">
          <div className="flex items-center gap-3 p-2">
            <Skeleton className="size-8 rounded-full" />
            <div className="flex-1 space-y-1.5">
              <Skeleton className="h-3.5 w-24" />
              <Skeleton className="h-3 w-32" />
            </div>
          </div>
        </SidebarFooter>
      </Sidebar>
      <SidebarInset>
        <header className="flex h-14 items-center gap-2 border-b px-4">
          <Skeleton className="size-7 rounded-md" />
          <div className="flex-1" />
        </header>
        <main className="flex-1 p-4 lg:p-6 space-y-6">
          <Skeleton className="h-8 w-48" />
          <div className="grid gap-4 md:grid-cols-3">
            <Skeleton className="h-32 rounded-lg" />
            <Skeleton className="h-32 rounded-lg" />
            <Skeleton className="h-32 rounded-lg" />
          </div>
        </main>
      </SidebarInset>
    </SidebarProvider>
  );
}

function PendingApproval({
  status,
  error,
  onRetry,
  onSignOut,
  email,
}: {
  status: string;
  error: string | null;
  onRetry: () => void;
  onSignOut: () => void;
  email?: string | null;
}) {
  const revoked = status === "revoked";
  return (
    <div className="min-h-screen flex items-center justify-center p-6">
      <div className="w-full max-w-md space-y-4 rounded-xl border bg-card p-6 text-center">
        <h1 className="text-xl font-semibold">
          {revoked ? "Access revoked" : "Waiting for approval"}
        </h1>
        <p className="text-sm text-muted-foreground">
          {revoked
            ? "Your access to the Summit Power cash flow dashboard has been removed."
            : "Your account is confirmed but not yet approved. Sophie Gratton must approve access before any cash flow data is visible."}
          {email ? ` (${email})` : ""}
        </p>
        {error && (
          <p className="text-sm text-destructive">
            Could not verify your access status: {error}
          </p>
        )}
        <div className="flex justify-center gap-2">
          <button
            type="button"
            onClick={onRetry}
            className="rounded-md border px-3 py-2 text-sm hover:bg-accent"
          >
            Check again
          </button>
          <button
            type="button"
            onClick={onSignOut}
            className="rounded-md border px-3 py-2 text-sm hover:bg-accent"
          >
            Sign out
          </button>
        </div>
      </div>
    </div>
  );
}

export function ProtectedRoute() {
  const {
    isAuthenticated,
    isApproved,
    approvalStatus,
    approvalError,
    isLoading,
    refreshApproval,
    signOut,
    user,
  } = useAuth();

  if (isLoading) return <AppSkeleton />;
  if (!isAuthenticated) return <Navigate to="/login" replace />;
  // Authenticated but not approved: render nothing that queries cashflow data.
  if (!isApproved) {
    return (
      <PendingApproval
        status={approvalStatus}
        error={approvalError}
        email={user?.email}
        onRetry={() => void refreshApproval()}
        onSignOut={() => void signOut()}
      />
    );
  }

  return <Outlet />;
}
