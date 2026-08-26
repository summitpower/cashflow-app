import type { Session, User } from "@supabase/supabase-js";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
} from "react";
import { supabase } from "@/lib/supabase";

export type ApprovalStatus = "unknown" | "pending" | "approved" | "revoked";

interface AuthContextType {
  user: User | null;
  session: Session | null;
  isLoading: boolean;
  isAuthenticated: boolean;
  /** True only when the database has an approved user_access row. */
  isApproved: boolean;
  approvalStatus: ApprovalStatus;
  approvalError: string | null;
  refreshApproval: () => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType>({
  user: null,
  session: null,
  isLoading: true,
  isAuthenticated: false,
  isApproved: false,
  approvalStatus: "unknown",
  approvalError: null,
  refreshApproval: async () => {},
  signOut: async () => {},
});

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [approvalStatus, setApprovalStatus] =
    useState<ApprovalStatus>("unknown");
  const [approvalError, setApprovalError] = useState<string | null>(null);

  // Approval is a server-side fact: the RLS-protected user_access row (and the
  // is_approved_user() helper it feeds) is the single source of truth. Signing
  // up or confirming an email never grants access on its own.
  const loadApproval = useCallback(async (currentUser: User | null) => {
    if (!currentUser) {
      setApprovalStatus("unknown");
      setApprovalError(null);
      return;
    }
    const { data, error } = await supabase
      .from("user_access")
      .select("status")
      .eq("user_id", currentUser.id)
      .maybeSingle();
    if (error) {
      // Fail closed: never assume approval when the check itself failed.
      setApprovalStatus("unknown");
      setApprovalError(error.message);
      return;
    }
    setApprovalError(null);
    const status = (data?.status ?? "pending") as string;
    setApprovalStatus(
      status === "approved"
        ? "approved"
        : status === "revoked"
          ? "revoked"
          : "pending",
    );
  }, []);

  useEffect(() => {
    let cancelled = false;

    supabase.auth.getSession().then(async ({ data: { session } }) => {
      if (cancelled) return;
      setSession(session);
      setUser(session?.user ?? null);
      await loadApproval(session?.user ?? null);
      if (!cancelled) setIsLoading(false);
    });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      setSession(session);
      setUser(session?.user ?? null);
      setIsLoading(true);
      void loadApproval(session?.user ?? null).finally(() => {
        if (!cancelled) setIsLoading(false);
      });
    });

    return () => {
      cancelled = true;
      subscription.unsubscribe();
    };
  }, [loadApproval]);

  const signOut = async () => {
    await supabase.auth.signOut();
    setApprovalStatus("unknown");
    setApprovalError(null);
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        session,
        isLoading,
        isAuthenticated: !!user,
        isApproved: approvalStatus === "approved",
        approvalStatus,
        approvalError,
        refreshApproval: () => loadApproval(user),
        signOut,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
