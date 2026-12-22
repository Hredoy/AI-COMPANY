<?php

namespace App\Console\Commands;

use App\Services\Sandbox;
use Illuminate\Console\Command;

/** Probes the real sandbox container. The feature tests use a stand-in, so run this after changing it. */
class SandboxCheck extends Command
{
    protected $signature = 'company:sandbox-check';

    protected $description = 'Check that the sandbox runs code and stays isolated';

    public function handle(Sandbox $sandbox): int
    {
        $blocked = "import socket\ntry:\n socket.create_connection(('1.1.1.1', 443), 3); print('NET')\nexcept Exception:\n print('blocked')";
        $flood = "import os\nwhile True:\n try: os.fork()\n except Exception: pass";
        $checks = [
            'php runs' => ['php', '<?php echo 6*7;', '42'],
            'node runs' => ['node', 'console.log(6*7)', '42'],
            'runs as nobody' => ['python', 'import os; print(os.getuid(), os.getgid())', '65534 65534'],
            'no network' => ['python', $blocked, 'blocked'],
            'no secrets' => ['python', 'import os; print(any("KEY" in k or "TOKEN" in k or "PASSWORD" in k for k in os.environ))', 'False'],
            'job folder closed' => ['python', "import os\ntry: os.listdir('/jobs/in')\nexcept PermissionError: print('closed')", 'closed'],
            'background child does not hang it' => ['python', "import subprocess; subprocess.Popen(['sleep', '300'], start_new_session=True); print(1)", '1'],
            'odd file is left' => ['python', "open('/tmp/..note', 'w').write('x'); print('left')", 'left'],
            'and removed for the next job' => ['python', "import os; print(os.path.exists('/tmp/..note'))", 'False'],
            'time limit' => ['python', 'while True: pass', 'stopped'],
            'cannot stop its own timer for ever' => ['python', 'import os, signal, time; os.kill(os.getppid(), signal.SIGSTOP); time.sleep(300)', 'stopped'],
            'process flood ends' => ['python', $flood, 'stopped'],
            'works after all that' => ['php', '<?php echo "fine";', 'fine'],
        ];
        $failed = 0;
        foreach ($checks as $name => [$language, $code, $expected]) {
            [, $output] = $sandbox->run($language, $code);
            $ok = str_contains($output, $expected);
            $failed += $ok ? 0 : 1;
            $this->line(($ok ? 'ok   ' : 'FAIL ').$name.($ok ? '' : ': '.mb_substr($output, 0, 200)));
        }

        return $failed ? self::FAILURE : self::SUCCESS;
    }
}
