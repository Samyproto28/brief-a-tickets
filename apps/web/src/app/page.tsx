export default function HomePage() {
  return (
    <div className="flex min-h-screen flex-col">
      <a
        className="sr-only focus:not-sr-only focus:absolute focus:top-4 focus:left-4 focus:z-50 focus:rounded focus:bg-sky-400 focus:px-4 focus:py-2 focus:text-slate-950"
        href="#contenido"
      >
        Saltar al contenido
      </a>
      <header className="border-b border-slate-800 px-6 py-4">
        <p className="mx-auto max-w-3xl text-sm font-semibold tracking-wide text-sky-300">
          Brief a Tickets Técnicos
        </p>
      </header>
      <main
        id="contenido"
        className="mx-auto flex w-full max-w-3xl flex-1 flex-col justify-center gap-8 px-6 py-16"
      >
        <section aria-labelledby="titulo-portada" className="space-y-4">
          <h1
            id="titulo-portada"
            className="text-4xl font-semibold tracking-tight text-white sm:text-5xl"
          >
            De un brief de producto a tickets técnicos verificables
          </h1>
          <p className="text-lg leading-8 text-slate-300">
            Brief a Tickets Técnicos convertirá la documentación real de tu proyecto en tickets con
            criterios de aceptación y fuentes citadas.
          </p>
        </section>
        <section
          aria-labelledby="estado-portada"
          className="rounded-xl border border-slate-800 bg-slate-900/60 p-6"
        >
          <h2 id="estado-portada" className="text-xl font-semibold text-white">
            Estado del proyecto
          </h2>
          <p className="mt-2 max-w-prose leading-7 text-slate-300">
            La portada mínima ya está disponible. El flujo de generación con RAG y citas se
            habilitará en una próxima entrega; todavía no acepta briefs ni llama a proveedores
            externos.
          </p>
        </section>
      </main>
      <footer className="border-t border-slate-800 px-6 py-6">
        <p className="mx-auto max-w-3xl text-sm text-slate-400">
          Base del monorepo · Next.js, React y Tailwind CSS
        </p>
      </footer>
    </div>
  );
}
