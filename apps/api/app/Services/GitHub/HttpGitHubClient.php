<?php

namespace App\Services\GitHub;

use App\Services\Memory\SecretScanner;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Http\Client\PendingRequest;
use Illuminate\Http\Client\RequestException;
use Illuminate\Support\Facades\Http;

/**
 * GitHub REST client. UNVERIFIED against live GitHub: paths follow the public REST docs (pulls, pulls/{n}/merge) but have
 * not been exercised against a real repository. Auth is a Bearer token from configuration; error text is redacted.
 */
class HttpGitHubClient implements GitHubClient
{
    public function __construct(private string $apiUrl, #[\SensitiveParameter] private string $token)
    {
    }

    public function openPullRequest(string $fullName, string $head, string $base, string $title, string $body): array
    {
        $json = $this->send(fn () => $this->request()->post($this->url($fullName, 'pulls'), [
            'title' => $title, 'head' => $head, 'base' => $base, 'body' => $body,
        ]));

        $this->need($json, ['number', 'html_url']);

        return ['number' => (int) $json['number'], 'url' => (string) $json['html_url'], 'head_sha' => (string) ($json['head']['sha'] ?? '')];
    }

    public function getPullRequest(string $fullName, int $number): array
    {
        $json = $this->send(fn () => $this->request()->get($this->url($fullName, "pulls/{$number}")));

        $this->need($json, ['state', 'html_url']);

        return [
            'state' => (string) $json['state'],
            'merged' => (bool) ($json['merged'] ?? false),
            'head_sha' => (string) ($json['head']['sha'] ?? ''),
            'url' => (string) $json['html_url'],
            'base' => (string) ($json['base']['ref'] ?? ''),
        ];
    }

    public function mergePullRequest(string $fullName, int $number, string $sha): array
    {
        $json = $this->send(fn () => $this->request()->put($this->url($fullName, "pulls/{$number}/merge"), ['sha' => $sha]));

        return ['merged' => (bool) ($json['merged'] ?? false), 'sha' => $json['sha'] ?? null];
    }

    /** @return array<string,mixed> */
    private function send(\Closure $call): array
    {
        try {
            $response = $call();
            $response->throw();

            return (array) $response->json();
        } catch (RequestException $e) {
            throw new GitHubError($this->redact($e->response->body() ?: $e->getMessage()), $e->response->status());
        } catch (ConnectionException $e) {
            throw new GitHubError($this->redact($e->getMessage()), 0);
        } catch (GitHubError $e) {
            throw $e;
        } catch (\Throwable $e) {
            // Anything else (transport, decoding, handler bugs): no outcome is known. No previous exception is kept,
            // so the original (unscrubbed) message and trace never reach a log or renderer.
            throw new GitHubError($this->redact($e->getMessage()), 0);
        }
    }

    /** @param array<string,mixed> $json @param list<string> $keys */
    private function need(array $json, array $keys): void
    {
        foreach ($keys as $k) {
            if (! isset($json[$k])) {
                throw new GitHubError('Unexpected response from GitHub.', 502);
            }
        }
    }

    private function scrubToken(string $text): string
    {
        if ($this->token === '') {
            return $text;
        }

        return str_replace([$this->token, rawurlencode($this->token), urlencode($this->token)], '[redacted]', $text);
    }

    private function redact(string $text): string
    {
        $text = $this->scrubToken($text);
        [$text] = (new SecretScanner)->redact($text);
        $text = $this->scrubToken($text);

        return $text;
    }

    private function request(): PendingRequest
    {
        return Http::withToken($this->token)->acceptJson()->withHeaders(['X-GitHub-Api-Version' => '2022-11-28'])->connectTimeout(5)->timeout(15);
    }

    private function url(string $fullName, string $path): string
    {
        return rtrim($this->apiUrl, '/')."/repos/{$fullName}/{$path}";
    }
}
