import { SignIn } from "@/components/SignIn";
import { TestUserLoginSection } from "@/components/TestUserLoginSection";

const SP_RED = "#C8102E";

export function LoginPage() {
  return (
    <div className="flex-1 flex items-center justify-center p-4 relative">
      <div className="absolute inset-0 -z-10 overflow-hidden">
        <div className="absolute top-0 left-1/4 size-96 rounded-full bg-primary/10 blur-3xl" />
        <div className="absolute bottom-0 right-1/4 size-96 rounded-full bg-primary/5 blur-3xl" />
      </div>

      <div className="w-full max-w-sm space-y-6">
        <div className="text-center space-y-2">
          <div
            className="mx-auto size-12 rounded-xl flex items-center justify-center mb-4"
            style={{ backgroundColor: SP_RED }}
          >
            <span className="text-white font-black text-lg">SP</span>
          </div>
          <h1 className="text-2xl font-bold tracking-tight">Summit Power</h1>
          <p className="text-muted-foreground text-sm">
            Cash Flow Dashboard — sign in with your summitpower.com.au email
          </p>
        </div>

        <TestUserLoginSection />
        <SignIn />

        <p className="text-center text-xs text-muted-foreground">
          New to the dashboard?{" "}
          <a href="/signup" className="underline hover:text-foreground transition-colors">
            Create an account
          </a>
        </p>
      </div>
    </div>
  );
}
