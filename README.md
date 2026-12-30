# sauna-web
Sauna Studio web


## Scope

利用者向けSvelteKit / TypeScript Web。予約・決済・チャットのUIを提供する。

## Architecture

Sauna APIを正本とし、WebAuthn / Passkeyでログインする。最新安定版ブラウザを対象にVintage・Pumpkinを参照する。

## Verification

`bun install --frozen-lockfile`、`bun run check`、`bun run lint`、`bun run test:unit`、`bun run build`、`bun run test:e2e`を実行する。

CIはRepository policyに加え、Bunの型検査・lint・単体テスト・build・公開画面のPlaywright検証を実行します。実API/DBを使うPasskeyの`bun run test:auth`はローカル専用の別検証です。

[AGENTS.md](AGENTS.md) と [CONTRIBUTING.md](CONTRIBUTING.md) に従い、Issueの依存関係を満たしてから独立Review Agentを並行起動して実装します。共通規則適用元: [sauna-studio/.github@075c6695309d](https://github.com/sauna-studio/.github/tree/075c6695309d28baad2dc1391d7d3821b81142cc)。


## ローカルWeb基盤（2026-11-01）

SvelteKit / Svelte 5 Runes / TypeScript / BunでローカルPasskey認証と本人のPasskey管理を実装しています。追加・失効には既存Passkeyでの新しい署名/UV確認が必要です。変更成功時は全セッションからログアウトし、再ログインを要求します。最後の有効なPasskeyは失効できません。決済・予約確定・施設や社員の業務管理、全Passkey喪失時の回復は未実装です。

実行・検証手順と依存構成は [Local development](docs/LOCAL_DEVELOPMENT.md)、生成UIの出典は [UI provenance](docs/UI_PROVENANCE.md) を参照してください。

## 空き状況の検索

ホームの「空き状況を調べる」から、指定施設の公開商品の定員・利用時間・残数を確認できます。検索では在庫を確保しません。[ローカルでの使い方と検証範囲](docs/LOCAL_DEVELOPMENT.md#availability)を参照してください。

## 予約カート

空きのあるサウナとテントを選び、Passkey でログインすると、料金の明細と合計を確認できます。同じ施設・人数で、宿泊中は出発日までの利用をまとめられます。見積もりは最長10分で、在庫は確保しません。仮押さえは同じ施設で1件、最長15分です。どちらも最初の利用開始時刻を超えません。

仮押さえ前なら、同じ施設・人数・日時でテントを再検索し、張数を入力して「張数を変更」を押すと、明細を削除せずに変更できます。変更後は見積もりを取り直してください。見積もり、仮押さえ、予約作成の結果を確認したら、Tab キーで次の操作に進めます。

ローカル環境で支払い待ちの予約作成と決済前の取消まで試せます。**予約はまだ確定しません。** 仮押さえ後に変更する場合は、同じタブで先に仮押さえを解除してください。[カートの動作](docs/LOCAL_DEVELOPMENT.md#booking-cart)と[使い捨てDBでの結合試験](tests/auth/README.md)を参照してください。

## 予約を確認する

ホームかログイン画面の「予約を確認」から、施設IDを入力し、表示する範囲を選んで「予約を表示」を押してください。別のタブでも、同じアカウントで作成した予約の明細を確認できます。決済を開始する前で期限内なら、明細から予約全体を取り消せます。仮押さえだけのものは一覧に含みません。

「決済前の予約」には、決済を開始したものを含みません。「決済後も含むすべて」では、確定待ち、確定、取消、返金、要確認の状況を区別して表示します。返金を施設が手作業で進めている取消には、その旨を案内し、返金済みとは示しません。確定した予約は、API が受け付ける場合に限り、取消料と返金予定額を確認してから取消を申請できます。通常のローカル API は履歴用の接続を設定しないため、履歴を取得できない旨を表示します。決済前の一覧で代替しません。表示範囲や期限については[開発手順](docs/LOCAL_DEVELOPMENT.md#customer-reservations)を参照してください。

明細の下の「施設とのメッセージ」では、その予約について施設とやり取りできます。返信が届いても通知はありません。[メッセージの動作](docs/LOCAL_DEVELOPMENT.md#messages-with-the-facility)を参照してください。

期限内で支払い待ちの明細から「Stripe のテスト決済へ進む」を選べます。通常のローカル API は決済機能が無効なため、決済画面を開けない旨を表示します。遷移は合成応答を使うブラウザ試験で確認します。**この画面に戻ったことや「決済前の予約」にないことから、支払い完了や取消は判断できません。**
