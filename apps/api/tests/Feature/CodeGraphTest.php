<?php

namespace Tests\Feature;

use App\Models\Project;
use App\Models\ProjectRepository;
use App\Models\User;
use App\Services\CodeGraph\CodeIndexer;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Process;
use Tests\TestCase;

class CodeGraphTest extends TestCase
{
    use RefreshDatabase;

    private string $dir;

    protected function setUp(): void
    {
        parent::setUp();
        $this->dir = sys_get_temp_dir().DIRECTORY_SEPARATOR.'cg-'.uniqid();
        mkdir($this->dir.'/src', 0777, true);
        file_put_contents($this->dir.'/src/UserService.php', "<?php\nnamespace App;\nclass UserService\n{\n    public function findUser(int \$id) {}\n    private static function hashPassword() {}\n}\n");
        file_put_contents($this->dir.'/src/api.ts', "export function loadUsers() {}\nexport const fetchUser = async (id: string) => {};\nexport class UserStore {}\ninterface UserRow {}\nexport type UserId = string;\n");
        file_put_contents($this->dir.'/tool.py', "class Tool:\n    def run(self):\n        pass\n\ndef main():\n    pass\n");
        file_put_contents($this->dir.'/.env', "SECRET=hunter2\nfunction leak() {}\n");
        file_put_contents($this->dir.'/id_rsa.php', "<?php function stolen() {}\n");
        file_put_contents($this->dir.'/ignored.ts', "export function ignoredOne() {}\n");
        file_put_contents($this->dir.'/.gitignore', "ignored.ts\n");
        file_put_contents($this->dir.'/logo.png', "\x89PNG\x00\x01");
        file_put_contents($this->dir.'/huge.ts', "export function hugeFn() {}\n".str_repeat('//x'.PHP_EOL, 200000));
        foreach ([['init', '-q'], ['add', '-A'], ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'x']] as $args) {
            Process::path($this->dir)->run(array_merge(['git'], $args))->throw();
        }
    }

    protected function tearDown(): void
    {
        $this->rm($this->dir);
        parent::tearDown();
    }

    private function rm(string $d): void
    {
        if (is_file($d) || is_link($d)) {
            @chmod($d, 0666);
            @unlink($d);

            return;
        }
        if (! is_dir($d)) {
            return;
        }
        foreach (scandir($d) as $f) {
            if ($f !== '.' && $f !== '..') {
                $this->rm("$d/$f");
            }
        }
        @rmdir($d);
    }

    private function repo(?string $path = null): ProjectRepository
    {
        $p = Project::firstOrCreate(['key' => 'ERP'], ['name' => 'ERP']);

        return ProjectRepository::create(['project_id' => $p->id, 'provider' => 'local', 'full_name' => 'o/erp', 'default_branch' => 'main', 'protected_branches' => ['main'], 'local_path' => $path ?? $this->dir]);
    }

    private function as(string $role): User
    {
        $u = User::factory()->create(['role' => $role]);
        $this->actingAs($u, 'sanctum');

        return $u;
    }

    public function test_indexes_symbols_by_language_with_line_numbers(): void
    {
        $r = $this->repo();
        $stats = app(CodeIndexer::class)->index($r);

        $sym = fn (string $name) => DB::table('code_symbols')->join('code_files', 'code_files.id', '=', 'code_symbols.file_id')->where('code_symbols.name', $name)->first();
        $this->assertSame('class', $sym('UserService')->kind);
        $this->assertSame(3, (int) $sym('UserService')->line);
        $this->assertSame('function', $sym('findUser')->kind);
        $this->assertSame('function', $sym('hashPassword')->kind);
        foreach (['loadUsers', 'fetchUser'] as $n) {
            $this->assertSame('function', $sym($n)->kind, $n);
        }
        foreach (['UserStore', 'UserRow'] as $n) {
            $this->assertNotNull($sym($n), $n);
        }
        $this->assertSame('type', $sym('UserId')->kind);
        $this->assertSame('class', $sym('Tool')->kind);
        $this->assertSame('function', $sym('main')->kind);
        $this->assertSame('python', $sym('main')->language);
        $this->assertGreaterThanOrEqual(3, $stats['files']);
    }

    public function test_skips_secrets_ignored_files_binaries_and_oversized_files_and_stores_no_code(): void
    {
        $r = $this->repo();
        app(CodeIndexer::class)->index($r);

        $paths = DB::table('code_files')->pluck('path')->all();
        foreach (['.env', 'id_rsa.php', 'ignored.ts', 'logo.png', 'huge.ts'] as $skip) {
            $this->assertNotContains($skip, $paths, $skip);
        }
        foreach (['leak', 'stolen', 'ignoredOne', 'hugeFn'] as $n) {
            $this->assertSame(0, DB::table('code_symbols')->where('name', $n)->count(), $n);
        }
        $this->assertFalse(\Schema::hasColumn('code_symbols', 'body'));
        $this->assertFalse(\Schema::hasColumn('code_files', 'content'));
    }

    public function test_reindex_replaces_old_rows_and_drops_deleted_files(): void
    {
        $r = $this->repo();
        $ix = app(CodeIndexer::class);
        $ix->index($r);
        file_put_contents($this->dir.'/tool.py', "def renamed():\n    pass\n");
        unlink($this->dir.'/src/api.ts');
        Process::path($this->dir)->run(['git', 'add', '-A'])->throw();
        $ix->index($r);

        $this->assertSame(0, DB::table('code_symbols')->where('name', 'main')->count());
        $this->assertSame(1, DB::table('code_symbols')->where('name', 'renamed')->count());
        $this->assertSame(0, DB::table('code_files')->where('path', 'src/api.ts')->count());
        $this->assertSame(1, DB::table('code_symbols')->where('name', 'renamed')->count(), 'no duplicates');
    }

    public function test_a_missing_or_non_git_checkout_is_refused_without_touching_existing_rows(): void
    {
        $r = $this->repo();
        $ix = app(CodeIndexer::class);
        $ix->index($r);
        $before = DB::table('code_symbols')->count();

        foreach ([$this->dir.'/nope', sys_get_temp_dir(), ''] as $bad) {
            $r->update(['local_path' => $bad === '' ? null : $bad]);
            try {
                $ix->index($r->fresh());
                $this->fail("expected refusal for [$bad]");
            } catch (\InvalidArgumentException|\RuntimeException $e) {
                $this->assertNotSame('', $e->getMessage());
            }
        }
        $this->assertSame($before, DB::table('code_symbols')->count());
    }

    public function test_api_index_is_for_managers_and_search_ranks_exact_then_prefix_then_contains(): void
    {
        $r = $this->repo();
        $this->getJson("/api/v1/projects/{$r->project_id}/code/search?q=user")->assertStatus(401);

        $this->as('viewer');
        $this->postJson("/api/v1/projects/{$r->project_id}/code/index")->assertStatus(403);

        $this->as('manager');
        $this->postJson("/api/v1/projects/{$r->project_id}/code/index")->assertOk()->assertJsonPath('data.repositories', 1);
        $this->assertSame(1, DB::table('audit_logs')->where('action', 'code.index')->count());

        $this->as('viewer');
        $rows = $this->getJson("/api/v1/projects/{$r->project_id}/code/search?q=user")->assertOk()->json('data');
        $names = array_column($rows, 'name');
        $this->assertContains('UserService', $names);
        $this->assertContains('findUser', $names, 'contains match');
        $this->assertContains('src/UserService.php', array_column($rows, 'path'));
        $exact = $this->getJson("/api/v1/projects/{$r->project_id}/code/search?q=main")->json('data');
        $this->assertSame('main', $exact[0]['name']);
        $this->assertSame(['name', 'kind', 'line', 'path', 'language', 'repository'], array_keys($exact[0]));

        $this->getJson("/api/v1/projects/{$r->project_id}/code/search?q=")->assertStatus(422);
        $this->assertSame([], $this->getJson("/api/v1/projects/{$r->project_id}/code/search?q=zzzznothing")->json('data'));
        $this->assertSame([], $this->getJson("/api/v1/projects/{$r->project_id}/code/search?q=%25")->json('data'), 'LIKE wildcards are literal');
    }
}
