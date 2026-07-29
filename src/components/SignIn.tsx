import { ArrowLeft, Loader2 } from "lucide-react";
import { useState } from "react";
import { supabase } from "@/lib/supabase";
import { Button } from "./ui/button";
import { Card, CardContent } from "./ui/card";
import { Input } from "./ui/input";
import { Label } from "./ui/label";

type Step =
  | "signIn"
  | { type: "forgot" }
  | { type: "reset-sent"; email: string };

export function SignIn() {
  const [step, setStep] = useState<Step>("signIn");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  if (step === "signIn") {
    return (
      <Card variant="elevated">
        <CardContent className="pt-6">
          <form
            onSubmit={async e => {
              e.preventDefault();
              setError("");
              setLoading(true);
              const formData = new FormData(e.currentTarget);
              const email = formData.get("email") as string;
              const password = formData.get("password") as string;
              const { error } = await supabase.auth.signInWithPassword({ email, password });
              if (error) setError(error.message);
              setLoading(false);
            }}
            className="space-y-4"
          >
            <div className="space-y-2">
              <Label htmlFor="email">Email</Label>
              <Input
                id="email"
                name="email"
                type="email"
                placeholder="you@summitpower.com.au"
                autoComplete="email"
                className="h-11"
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="password">Password</Label>
              <Input
                id="password"
                name="password"
                type="password"
                autoComplete="current-password"
                className="h-11"
                required
              />
            </div>
            {error && <p className="text-sm text-destructive">{error}</p>}
            <Button type="submit" className="w-full h-11" disabled={loading}>
              {loading ? <Loader2 className="animate-spin" /> : "Sign in"}
            </Button>
            <button
              type="button"
              className="w-full text-sm text-muted-foreground hover:text-foreground transition-colors"
              onClick={() => { setStep({ type: "forgot" }); setError(""); }}
            >
              Forgot password?
            </button>
          </form>
        </CardContent>
      </Card>
    );
  }

  if (step !== "signIn" && step.type === "forgot") {
    return (
      <Card variant="elevated">
        <CardContent className="pt-6">
          <form
            onSubmit={async e => {
              e.preventDefault();
              setError("");
              setLoading(true);
              const formData = new FormData(e.currentTarget);
              const email = formData.get("email") as string;
              const { error } = await supabase.auth.resetPasswordForEmail(email, {
                redirectTo: `${window.location.origin}/reset-password`,
              });
              if (error) {
                setError(error.message);
                setLoading(false);
              } else {
                setStep({ type: "reset-sent", email });
                setLoading(false);
              }
            }}
            className="space-y-4"
          >
            <button
              type="button"
              className="flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
              onClick={() => { setStep("signIn"); setError(""); }}
            >
              <ArrowLeft className="size-3.5" /> Back to sign in
            </button>
            <div className="space-y-1">
              <p className="font-medium">Reset password</p>
              <p className="text-sm text-muted-foreground">
                Enter your email and we&apos;ll send a reset link.
              </p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="email">Email</Label>
              <Input
                id="email"
                name="email"
                type="email"
                placeholder="you@summitpower.com.au"
                className="h-11"
                required
              />
            </div>
            {error && <p className="text-sm text-destructive">{error}</p>}
            <Button type="submit" className="w-full h-11" disabled={loading}>
              {loading ? <Loader2 className="animate-spin" /> : "Send reset link"}
            </Button>
          </form>
        </CardContent>
      </Card>
    );
  }

  // reset-sent
  const sentStep = step as { type: "reset-sent"; email: string };
  return (
    <Card variant="elevated">
      <CardContent className="pt-6 space-y-4">
        <div className="space-y-1">
          <p className="font-medium">Check your email</p>
          <p className="text-sm text-muted-foreground">
            We sent a reset link to <strong>{sentStep.email}</strong>.
          </p>
        </div>
        <button
          type="button"
          className="flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
          onClick={() => setStep("signIn")}
        >
          <ArrowLeft className="size-3.5" /> Back to sign in
        </button>
      </CardContent>
    </Card>
  );
}
