import { useConvexAuth } from "convex/react";
import { Navigate, Link } from "react-router-dom";
import { Button } from "@/components/ui/button";

const SP_RED = "#C8102E";

export function LandingPage() {
  const { isAuthenticated, isLoading } = useConvexAuth();

  if (!isLoading && isAuthenticated) {
    return <Navigate to="/dashboard" replace />;
  }

  return (
    <div className="flex-1 flex flex-col items-center justify-center px-4 py-16">
      <div className="max-w-sm text-center space-y-6">
        <div
          className="w-16 h-16 rounded-2xl flex items-center justify-center text-white text-2xl font-black mx-auto"
          style={{ backgroundColor: SP_RED }}
        >
          SP
        </div>
        <div>
          <h1 className="text-2xl font-bold">Summit Power</h1>
          <p className="text-muted-foreground mt-1">Cash Flow Forecast Dashboard</p>
        </div>
        <p className="text-sm text-muted-foreground">
          Internal tool for Summit Power staff. Sign in with your summitpower.com.au email.
        </p>
        <div className="flex flex-col gap-2">
          <Button asChild style={{ backgroundColor: SP_RED }}>
            <Link to="/login">Sign In</Link>
          </Button>
        </div>
      </div>
    </div>
  );
}
