// Runs inside the TeX engine's worker (loaded there by compiler.js, not by the page).
//
// The engine's own scripts always stop at the first error. This puts a switch on that: with it off TeX does what it does
// on a desktop in nonstop mode, notes the error, goes on, and the PDF still comes out.

(() => {
  let stopOnError = true;
  self.addEventListener('message', ({ data }) => { if (data && 'texdesk_stop_on_error' in data) stopOnError = !!data.texdesk_stop_on_error; });

  const run = self.BusytexPipeline.prototype._run_cmd;
  self.BusytexPipeline.prototype._run_cmd = function runCommand(Module, FS, cmd, messages, ...rest) {
    if (stopOnError || !/latex$/.test(cmd[0])) return run.call(this, Module, FS, cmd, messages, ...rest);
    // The pipeline judges a run by what TeX printed, and batch mode prints nothing.
    const relaxed = cmd.filter((part) => part !== '--halt-on-error').map((part) => (part === '--interaction=batchmode' ? '--interaction=nonstopmode' : part));
    const final = messages.includes('No pages of output.');
    const fatal = ['Fatal error occurred', 'That was a fatal error', ...(final ? ['no output PDF file produced', 'No pages of output.'] : [])];
    return run.call(this, Module, FS, relaxed, fatal, ...rest);
  };
})();
