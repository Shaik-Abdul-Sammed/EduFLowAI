import Link from "next/link";

export default function Home() {
  const webPortalUrl = process.env.NEXT_PUBLIC_APP_URL || "https://eduflow-web.onrender.com";

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-slate-950 px-6 py-16 text-slate-100">
      <main className="w-full max-w-3xl rounded-2xl border border-slate-800 bg-slate-900/90 p-10 shadow-2xl">
        <span className="inline-block rounded-full border border-blue-500/30 bg-blue-500/10 px-3 py-1 text-xs font-semibold uppercase tracking-wider text-blue-300">
          EduFlow AI OS
        </span>
        <h1 className="mt-4 text-3xl font-bold tracking-tight text-white sm:text-4xl">
          Autonomous University &amp; College Operating System
        </h1>
        <p className="mt-4 text-base leading-7 text-slate-300">
          Unified platform for multi-provider AI administrative officers, privacy-aware classroom attendance,
          statutory compliance (NAAC / NIRF / DPDP 2023), and early student risk intervention.
        </p>
        <div className="mt-8 flex flex-wrap gap-4">
          <a
            href={webPortalUrl}
            className="rounded-lg bg-blue-600 px-5 py-3 text-sm font-semibold text-white transition hover:bg-blue-500"
          >
            Launch Main Web Portal
          </a>
          <Link
            href="/api/health"
            className="rounded-lg border border-slate-700 px-5 py-3 text-sm font-semibold text-slate-200 transition hover:bg-slate-800"
          >
            Service Info
          </Link>
        </div>
      </main>
    </div>
  );
}
