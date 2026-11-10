<?php

namespace Tests\Unit;

use App\Services\GitHub\FakeGitHubClient;
use App\Services\GitHub\GitHubClient;
use App\Services\GitHub\GitHubError;
use App\Services\GitHub\GitHubUnavailable;
use App\Services\GitHub\HttpGitHubClient;
use App\Services\GitHub\NullGitHubClient;
use Illuminate\Http\Client\Request;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

class GitHubClientTest extends TestCase
{
    public function test_null_client_throws_unavailable_on_all_calls(): void
    {
        $c = new NullGitHubClient;
        foreach ([
            fn () => $c->openPullRequest('o/r', 'h', 'b', 't', 'x'),
            fn () => $c->getPullRequest('o/r', 1),
            fn () => $c->mergePullRequest('o/r', 1, 'sha'),
        ] as $call) {
            try {
                $call();
                $this->fail('expected GitHubUnavailable');
            } catch (GitHubUnavailable) {
                $this->addToAssertionCount(1);
            }
        }
    }

    public function test_binding_depends_on_token(): void
    {
        config(['github.token' => '']);
        $this->assertInstanceOf(NullGitHubClient::class, app(GitHubClient::class));
        config(['github.token' => 'tok']);
        $this->assertInstanceOf(HttpGitHubClient::class, app(GitHubClient::class));
    }

    public function test_open_posts_and_maps_response(): void
    {
        Http::fake(['api.github.com/*' => Http::response(['number' => 7, 'html_url' => 'https://github.com/o/r/pull/7', 'head' => ['sha' => 'abc']], 201)]);
        $r = (new HttpGitHubClient('https://api.github.com', 'secrettoken'))->openPullRequest('o/r', 'feat', 'main', 'T', 'B');
        $this->assertSame(['number' => 7, 'url' => 'https://github.com/o/r/pull/7', 'head_sha' => 'abc'], $r);
        Http::assertSent(fn (Request $q) => $q->method() === 'POST'
            && $q->url() === 'https://api.github.com/repos/o/r/pulls'
            && $q->header('Authorization') === ['Bearer secrettoken']
            && $q['head'] === 'feat' && $q['base'] === 'main');
    }

    public function test_get_maps_response(): void
    {
        Http::fake(['*' => Http::response(['state' => 'closed', 'merged' => true, 'html_url' => 'u', 'head' => ['sha' => 's'], 'base' => ['ref' => 'main']])]);
        $r = (new HttpGitHubClient('https://api.github.com', 't'))->getPullRequest('o/r', 3);
        $this->assertSame(['state' => 'closed', 'merged' => true, 'head_sha' => 's', 'url' => 'u', 'base' => 'main'], $r);
    }

    public function test_merge_puts_sha(): void
    {
        Http::fake(['*' => Http::response(['merged' => true, 'sha' => 'm1'])]);
        $r = (new HttpGitHubClient('https://api.github.com', 't'))->mergePullRequest('o/r', 7, 'abc');
        $this->assertSame(['merged' => true, 'sha' => 'm1'], $r);
        Http::assertSent(fn (Request $q) => $q->method() === 'PUT'
            && $q->url() === 'https://api.github.com/repos/o/r/pulls/7/merge' && $q['sha'] === 'abc');
    }

    public function test_unexpected_throwable_becomes_scrubbed_ambiguous_error_without_previous(): void
    {
        Http::fake(fn () => throw new \RuntimeException('handler blew up with secrettoken inside'));
        try {
            (new HttpGitHubClient('https://api.github.com', 'secrettoken'))->mergePullRequest('o/r', 7, 'abc');
            $this->fail('expected GitHubError');
        } catch (GitHubError $e) {
            $this->assertSame(0, $e->statusCode);
            $this->assertTrue($e->isAmbiguous());
            $this->assertNull($e->getPrevious());
            $this->assertStringNotContainsString('secrettoken', $e->getMessage());
        }
    }

    public function test_token_constructor_parameter_is_sensitive(): void
    {
        $param = (new \ReflectionMethod(HttpGitHubClient::class, '__construct'))->getParameters()[1];
        $this->assertSame('token', $param->getName());
        $this->assertNotEmpty($param->getAttributes(\SensitiveParameter::class));
    }

    public function test_error_is_redacted(): void
    {
        Http::fake(['*' => Http::response(['message' => 'bad creds secrettoken and ghp_abcdefghijklmnopqrstuvwxyz123456'], 422)]);
        try {
            (new HttpGitHubClient('https://api.github.com', 'secrettoken'))->mergePullRequest('o/r', 7, 'abc');
            $this->fail('expected GitHubError');
        } catch (GitHubError $e) {
            $this->assertSame(422, $e->statusCode);
            $this->assertStringNotContainsString('secrettoken', $e->getMessage());
            $this->assertStringNotContainsString('ghp_', $e->getMessage());
            $this->assertStringContainsString('[redacted]', $e->getMessage());
        }
    }

    public function test_2xx_missing_keys_throws_github_error(): void
    {
        Http::fake(['*' => Http::response(['foo' => 'bar'], 200)]);
        $c = new HttpGitHubClient('https://api.github.com', 'sekrettok');
        foreach ([
            fn () => $c->openPullRequest('o/r', 'h', 'b', 't', 'x'),
            fn () => $c->getPullRequest('o/r', 1),
        ] as $call) {
            try {
                $call();
                $this->fail('expected GitHubError');
            } catch (GitHubError $e) {
                $this->assertSame(502, $e->statusCode);
                $this->assertStringNotContainsString('sekrettok', $e->getMessage());
            }
        }
    }

    public function test_redacts_url_encoded_token_forms(): void
    {
        $tok = 'a b/c+d';
        Http::fake(['*' => Http::response(['message' => 'x '.rawurlencode($tok).' y '.urlencode($tok).' z '.$tok], 422)]);
        try {
            (new HttpGitHubClient('https://api.github.com', $tok))->mergePullRequest('o/r', 7, 'abc');
            $this->fail('expected GitHubError');
        } catch (GitHubError $e) {
            foreach ([$tok, rawurlencode($tok), urlencode($tok)] as $form) {
                $this->assertStringNotContainsString($form, $e->getMessage());
            }
        }
    }

    public function test_fake_records_and_guards_sha(): void
    {
        $f = new FakeGitHubClient;
        $f->headSha = 'new';
        try {
            $f->mergePullRequest('o/r', 1, 'stale');
            $this->fail('expected GitHubError');
        } catch (GitHubError $e) {
            $this->assertSame(409, $e->statusCode);
        }
        $this->assertFalse($f->merged);
        $this->assertTrue($f->mergePullRequest('o/r', 1, 'new')['merged']);
        $this->assertSame('closed', $f->getPullRequest('o/r', 1)['state']);
        $f->failWith = new GitHubUnavailable('x');
        $this->expectException(GitHubUnavailable::class);
        $f->getPullRequest('o/r', 1);
    }
}
