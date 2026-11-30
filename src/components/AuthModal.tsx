import { translate, useLocale } from '../lib/localization';
import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { X } from "lucide-react";
import { useAuth } from "../hooks/useAuth";
import BrandLogo from "./BrandLogo";

export default function AuthModal({
  isOpen,
  onClose,
}: {
  isOpen: boolean;
  onClose: () => void;
}) {
  useLocale();
  const { signIn } = useAuth();
  const navigate = useNavigate();
  const [kind, setKind] = useState<"client" | "staff">("client");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [caseNumber, setCaseNumber] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  if (!isOpen) return null;
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const result = await signIn(email, password, caseNumber, kind);
      if (result.error) throw result.error;
      setPassword("");
      onClose();
      navigate(result.role === "client" ? "/dashboard" : "/crm");
    } catch (failure) {
      setError(
        failure instanceof Error ? failure.message : "Unable to sign in",
      );
    } finally {
      setBusy(false);
    }
  };
  return (
    <div
      className="fixed inset-0 bg-black/70 flex items-center justify-center z-50 p-4"
      role="presentation"
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="auth-modal-title"
        className="app-auth-card rounded-xl p-8 w-full max-w-md relative text-slate-100"
      >
        <button
          type="button"
          aria-label={translate("Close sign in")}
          onClick={onClose}
          className="absolute right-4 top-4"
        >
          <X size={20} />
        </button>
        <BrandLogo className="w-28 h-auto mb-4" />
        <h2 id="auth-modal-title" className="text-2xl mb-6">
          {translate("Sign in ")}</h2>
        {error && (
          <p role="alert" className="text-red-300 mb-4">
            {translate(error)}
          </p>
        )}
        <form onSubmit={submit} className="space-y-4">
          <label className="block">
            {translate("Account type ")}<select
              className="app-input w-full p-3 mt-2 rounded-xl"
              value={kind}
              onChange={(e) => setKind(e.target.value as "client" | "staff")}
            >
              <option value="client">{translate("Client")}</option>
              <option value="staff">{translate("Staff")}</option>
            </select>
          </label>
          <label className="block">
            {translate("Email ")}<input
              className="app-input w-full p-3 mt-2 rounded-xl"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              autoComplete="username"
            />
          </label>
          <label className="block">
            {translate("Password ")}<input
              className="app-input w-full p-3 mt-2 rounded-xl"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              autoComplete="current-password"
            />
          </label>
          {kind === "client" && (
            <label className="block">
              {translate("Case number ")}<input
                className="app-input w-full p-3 mt-2 rounded-xl"
                value={caseNumber}
                onChange={(e) => setCaseNumber(e.target.value)}
                maxLength={64}
                autoCapitalize="none"
                autoComplete="off"
                spellCheck={false}
                required
              />
              <small>{translate("Capital letters must match your agent's code.")}</small>
            </label>
          )}
          <button
            disabled={busy}
            className="app-action-primary w-full p-3 rounded-xl"
          >
            {translate(busy ? "Signing in?" : "Sign in")}
          </button>
        </form>
        <div className="flex justify-between mt-5">
          <Link to="/forgot-password" onClick={onClose}>
            {translate("Forgot password? ")}</Link>
          <Link to="/register" onClick={onClose}>
            {translate("Create account ")}</Link>
        </div>
      </section>
    </div>
  );
}
