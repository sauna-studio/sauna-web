# Sauna Studio — 共通エージェント規則

共通規則の正本: `sauna-studio/.github/AGENTS.md`。各リポジトリにはこの規則の実効的なコピーと固有の検証コマンドを配置する。リンクだけで規則が継承されると判断しない。

## 目的・アーキテクチャ

川沿いの小規模サウナ施設の予約・決済・運営を開発する。初期は1施設でも施設IDと施設単位の認可を設計する。予約・決済・シフトなどの業務データはSauna API / PostgreSQLを正本とし、外部サービスを正本にしない。

API: Swift 6 / Hummingbird / PostgreSQL 18 / PostgresNIO / Atlas / OpenAPI / Swift OpenAPI Generator。Apple: SwiftUI、iOS・iPadOS 27.2以上。Web: SvelteKit / TypeScript。基盤: Terraform / Cloud Run / Cloud SQL / OCIコンテナ / OpenTelemetry（ローカル実行はApple container）。最新安定版OS・ブラウザを対象とし、不要な後方互換分岐を追加しない。

ログインはPasskey / WebAuthnのみ。社員のGoogle Workspace組織アカウントは所属・本人対応・API認可に使い、GoogleログインをSaunaセッション認証に代用しない。Stripeは決済処理を担当する。Google Cloud Swiftクライアントの対応範囲とWorkspace APIの対応範囲を個別に確認する。Google Chat Bot / sauna-mcpは`sauna-automation`で実装する。`zunda-pixel/GoogleChatApp`とそのProjectは対象外であり変更しない。

## 実装フローと役割

1. Issue、受け入れ条件、Sub-issues、Dependencies、既存PRとADRを読み、重複とブロッカーを確認する。
2. 実装計画を作る。Coding Agentが実装している間は、独立したReview Agentを必ず並行起動する。別コンテキストのレビューを用い、実装者自身の再読だけで代用しない。
3. 認証・決済・予約競合制御・個人情報・施設権限の変更はSecurity Review Agentも並行起動する。Bug Triage Agentは再現・重複確認、Tool Review AgentはMCP・Skills・CIの権限と実行安全性を確認する。
4. 指摘を修正し、実際にビルド・テスト・必要な動作検証を実行する。AIレビューのみで合格にしない。バグは重複を調べて必要ならIssueを作成し、回帰テストを追加する。
5. 再レビュー後、GitHub Actionsの成功を確認し、PRに実装内容・検証・レビュー結果・未解決事項を記録する。未実行チェックを成功と表現しない。

並行エージェントが利用できない場合はその制約を記録し、レビュー条件を満たすまでマージしない。レビューは自動でGitHubの承認票になるわけではない。

## コーディング・テスト

既存構成を尊重し、小さいIssue単位の変更にする。Swiftの並行性はSwift 6の検査を有効にし、無根拠な`@unchecked Sendable`やエラー握り潰しを避ける。TypeScriptはstrictを使用する。公開APIはOpenAPIで契約を先に明示し、生成物を手編集しない。DB変更はAtlasのバージョン管理されたmigrationと統合テストを伴う。

APIは`swift build` / `swift test`とPostgreSQL 18統合テスト、Webはlockfileによるinstall・型検査・単体テスト・production build・必要なPlaywright検証、Appleは対象Xcodeでbuild/testと必要なSimulator動作確認、Terraformはfmt / init -backend=false / validateを実行する。コード未配置の基盤PRは構造検査だけを実行し、アプリ検証済みと記録しない。

`.github`リポジトリで共通基盤を変更するときの検証は`python scripts/validate_repository.py`（Python 3.11以上、`scripts/validation-requirements.txt`を使用）と`actionlint`。他のリポジトリでは末尾の固有指針とREADMEにある実在する検証手順を使う。Reusable Workflowsは呼出先の実コード・lockfile・テストが存在してから有効化する。

## 記述の責務

- **コードには How**：実装方法をコードの構造・名前・処理で表現する。
- **テストコードには What**：期待する振る舞いと保証する結果を示す。
- **コミットログには Why**：変更が必要な理由と解決する問題を記録する。
- **コードコメントには Why not**：代替案を採用しない理由と必要な制約を説明する。

記述の責務の適用元: `sauna-studio/.github@8c079a24796dd0f5ea28f3c5e6fb0b017d4c80b6`。

## ワークアラウンドの追跡

不具合・制約を暫定的に回避する実装や継続的な運用を導入するときは、導入PRのmergeまでに必ず関連Issueの重複を確認し、既存Issueへ追記するか、無ければ追跡Issueを作成して`workaround`ラベルを付ける。導入後の別作業へ先送りしない。恒久的な設計や妥当な設定を、根拠なく暫定対処と扱わない。

追跡Issueには導入理由、影響範囲、該当コード・PR、恒久対応案、解消・削除条件、上流Issue/PR（該当する場合）、再確認の契機、回帰検証を記録する。必要なコード箇所にはWhy notコメントで制約とIssue参照を残し、導入PRからも追跡Issueを参照する。

Issues無効のforkでは、設定を変更せず利用側リポジトリのIssueへ完全URLで追跡する。秘密の脆弱性は公開Issueへ記載せずSECURITY.mdに従う。

導入PRでは追跡Issueを自動closeする記法を使わず参照する。恒久対応または回避策が不要になったことを、解消条件と回帰検証で確認してから追跡Issueを閉じる。

ワークアラウンド追跡規則の適用元: `sauna-studio/.github@3a0c901bf9f921d5a1af760479e0be2debd3a4d9`。

## セキュリティ

Secrets、トークン、個人情報、実顧客データをコード・ログ・Issue・PRに残さない。認証情報の値を出力しない。施設IDは信頼できるセッションと権限から検証し、全読み書きで施設境界を守る。金額は通貨と最小単位の整数で扱い、クライアントの価格を信頼しない。予約はDBトランザクション・制約・競合テストで過剰予約を防ぐ。Stripe webhookは署名と冪等性を検証し、決済成功をブラウザの戻り値で確定しない。

Google APIは最小scopeを使い、Domain-wide delegation・組織全体の権限・課金リソースは明示承認を得る。本番デプロイ自体は都度の明示承認を求めず実行してよい。既存の認証・権限設定、CI・レビュー条件は維持する。OpenTelemetryにPII・認証情報を含めない。Workflowは最小permissions、外部Actionsは完全なcommit SHA固定、checkoutの資格情報を永続化しない。PRの未信頼コードを`pull_request_target`で実行しない。

## MCP・Skills

開始時に実際に利用可能なMCP・Skills・CLIを確認する。GitHub MCP/CLI、TablePro/PostgreSQL/Atlas、XcodeMCPKit・NeoSimulator・SwiftUI Expert・Swift Build、Safari MCP・Playwright・SvelteKit関連Skillsを目的に応じて使う。公式導入方法と利用条件を検証してからローカル導入する。システム設定・認証・権限を無断で拡大しない。接続できないものは代替コマンドと未検証項目を記録する。インストール済みと利用済みを区別する。

## GitHub運用とドキュメント

`codex/`ブランチとPRを使い、`main`へ直接pushしない。既存変更・リポジトリ・ライセンスを上書きしない。必要なGitHub Issues/Projectsへの更新以外の他者宛メッセージは明示指示がない限り送信しない。Issueは横断Projectへ追加し、受け入れ条件と実際の依存関係を記録する。秘密の脆弱性は公開Issueで扱わずSECURITY.mdに従う。

PRには関連Issue、何が変わるか、実行したチェックと結果、独立Review/Security Reviewの結果、既知の制限を記録する。required checksをskipで満たしたように装わない。Releasesはテスト済みcommitと変更点を持ち、Environmentsは開発・検証・本番を分離する。Packagesは配布の必要が生じたときだけ使う。

重要な設計変更は`sauna-docs`のADRに背景・決定・代替案・影響を残し、Wikiに索引を反映する。繰り返すバグや重要なレビュー指摘は必要に応じてこの規則と各repoのAGENTS.mdを更新する。共通規則の更新は他repoへの追従PRを作り、適用元のcommitを明示する。

## sauna-web 固有指針

共通規則適用元: `sauna-studio/.github@075c6695309d28baad2dc1391d7d3821b81142cc`。

利用者向けSvelteKit / TypeScript Web。予約・決済・チャットのUIを提供する。

Sauna APIを正本とし、WebAuthn / Passkeyでログインする。最新安定版ブラウザを対象にVintage・Pumpkinを参照する。

実装後はbun install --frozen-lockfile / bun run check / bun run test:unit / bun run buildとPlaywright検証を実行する。

CIは共通Repository policyに加え、固定Bunでfrozen install/check/lint/unit/build/Playwrightを実行する。未実行の検証は成功と表現しない。

## GitHub Codexレビューとマージ条件

1. PRの自動Codexレビューを確認する。指摘ごとに根拠を確認し、必要なコード修正・回帰テストを行う。
2. 各レビューthreadに、修正内容・commit・検証結果を返信する。対応不要と判断した場合も理由を説明し、未解決事項を隠さない。
3. 対応後にPRへ正確に `@codex review` とコメントし、新しいレビューを依頼する。最新commitに対するレビュー結果を待つ。
4. 新しい指摘があれば同じ処理を繰り返す。GitHubのCodexが指摘なしと示し、未対応の指摘がなく、必須CIが成功した後だけマージする。
5. レビュー未着・連携未設定・利用上限・実行失敗は指摘なしと見なさない。原因と依頼URLを記録し、PRを開いたままにする。独立ローカルReview Agentの合格でこの条件を代替しない。

このGitHub上のレビューは、実装中の独立Review Agent並行起動と実ビルド・テストに追加する確認である。レビュー依頼だけで成功扱いにしない。自動返信・同じ依頼の連投を避け、レビューroundと対象commitをPRへ記録する。

共通追加規則の適用元: `sauna-studio/.github@e24383d0f9fe6784293e1b781edffd08750f0a20` (`policies/github-codex-review.md`)。

## ローカルWeb実装（2026-11-01ユーザー指定）

SvelteKit 3 / Svelte 5 Runes / TypeScript strict / Bun package manager・runtime / Vite / Tailwind CSS v4 / shadcn-svelte / Lucide Svelte (@lucide/svelte) / Superforms + Zod / openapi-fetch / Vitest / Playwright / ESLint + Prettierを使用する。Bunは1.4.4に固定しbun.lockを維持する。TypeScriptはKit3のpeer範囲である6系の安定版を使用する。生成したOpenAPI型はopenapi/sauna-api.yamlから再生成し、手編集しない。API契約の正本はsauna-api。

ローカルはApple containerを使い、Docker Engine/Desktop/CLI/Composeは使わない。実装と検証はローカル作業ブランチで進め、ユーザーの最新指示によりPR作成・Codex指摘対応・条件成立後のmergeを進める。mainへ直接pushしない。APIキー・秘密鍵・DBパスワード等が必要になった時点で依存作業を停止しユーザーへ確認する。無断生成、既存credential探索、認証無効化による迂回をしない。

起動はloopback限定。server-only API clientの接続先を外部入力から指定させない。固定127.0.0.1:8080のhealth/version、allowlist済み認証API、公開商品一覧と空き状況のGET、顧客本人の予約一覧と明細のGET（利用者が選んだ決済前または決済後も含む履歴の範囲。履歴を取得できないとき決済前の一覧で代替しない）、本人の予約についての施設とのメッセージ（ADR-0061）のGETと送信のPOST、顧客本人の見積もり・仮押さえ・支払い待ち予約作成・決済前取消・本人のテスト用 Checkout 開始・確定した予約の取消の試算と申請と照会に限定したPOSTだけを扱う。予約操作では同一Origin・顧客セッションを確認し、POSTはCSRFも必須とする。予約の一覧と明細はメモリ内だけで扱う。結果が未確認の取消申請だけは、申請 ID と条件をセッション由来の鍵で暗号化してタブに保存し、結果が分かれば消す。取消の申請は自動で再送しない。メッセージの本文は個人情報として扱い、ログ・URL・ブラウザーの保存領域に残さず、リンクにせず文字のまま表示する。公開検索は認証proxyと分離し、Cookie・認証情報の転送やredirectを認めない。Passkey UIと予約カート、BFFはローカル検証用。実決済・予約確定・社員Workspace承認・管理認可は未実装。実装済みの画面と未実装の業務機能を混同しない。

テスト決済は本人の明細から明示操作でのみ開始し、固定 API の checkout-sessions POST に予約 ID だけを送る。顧客セッション、同一 Origin、CSRF と期限を検査し、応答の予約 ID、期限、Stripe のテスト用 URL を照合する。決済 URL を DOM・ログ・ストレージに保存しない。帰着や一覧からの消失で入金や取消を判定しない。ブラウザ試験では外部遷移を捕捉し実際の決済事業者へ接続しない。

検証はbun install --frozen-lockfile、bun run check、bun run lint、bun run test:unit、bun run build、bun run test:e2e。PlaywrightのmobileはChromiumによるモバイル幅エミュレーションであり、Safari/iOS実機検証の代用としない。資格情報が必要な外部API検証を勝手に行わない。

認証E2Eはbun run build後bun run test:authでcanonical localhost:5173を使用する。localhost以外や別portを許可Originに追加して迂回しない。CDP仮想認証器だけを使い、実TouchID/PasswordManagerの操作・private keyの取り出し・trace/video/HAR/screenshot/storageStateの保存・Cookie/CSRFのログ出力を禁止する。API/PostgreSQLが稼働している時だけ実行し、通常CIの公開画面E2Eと区別する。

For adapter-bun 1.0, configure the canonical Origin with Kit paths.origin; runtime ORIGIN is not read. Keep original Host validation. Never bypass origin mismatches by disabling CSRF or adding trustedOrigins.

## 本人のPasskey管理

本人のcredential一覧・追加・失効はAPIのsessionとfresh署名/UVで検証する。追加は既存keyの認可と新key作成を別操作にし、intent/nonceを永続storageへ保存しない。失効は対象確認後に別keyで再認証し、最後のkeyと上限10はUIだけでなくAPIの競合制御で守る。管理成功で全session失効・再loginを要求する。pending認証器操作は離脱時にabortし、late結果を採用しない。staff本人のkey管理をWorkspace/施設の業務権限と混同しない。全credential喪失時の回復は未提供。

本番デプロイ方針の適用元: `sauna-studio/.github@26dc72fb5a9e3f61fe8316447e2542d48bd4661e`。
