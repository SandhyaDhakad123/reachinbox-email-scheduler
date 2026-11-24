import { Link } from "react-router-dom";
import { Button } from "../components/ui/Button";

export function NotFoundPage() {
  return (
    <main className="grid min-h-screen place-items-center bg-slate-50 px-6">
      <div className="max-w-md text-center">
        <p className="text-sm font-bold uppercase tracking-[0.18em] text-teal-700">
          Page not found
        </p>
        <h1 className="mt-3 text-3xl font-bold text-slate-950">
          This page isn’t in your workspace.
        </h1>
        <p className="mt-3 text-sm leading-6 text-slate-500">
          The link may be incorrect, or the page may have moved.
        </p>
        <Link className="mt-6 inline-flex" to="/">
          <Button>Back to dashboard</Button>
        </Link>
      </div>
    </main>
  );
}
