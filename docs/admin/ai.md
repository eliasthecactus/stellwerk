# AI assistant

Stellwerk can use a language model to help with text, to review records and to answer questions about the ISMS. You connect one provider under *Settings → AI assistant*: Claude (Anthropic), OpenAI, OpenRouter, Microsoft Foundry (Azure) or your own LiteLLM proxy. This page covers the connection. How people use the assistant is described in [Gap check and AI](../guide/gap-check-and-ai.md).

Without a provider, everything else in Stellwerk works as before. The gap check uses fixed rules and needs no AI.

## Connecting a provider

1. Open *Settings → AI assistant*.
2. Choose the *Provider*.
3. Fill in *Address*, *API key* and *Model* as the table below says.
4. Decide on *Send the other fields and links of the record as context*, see "What is sent to the provider" below.
5. Press *Save and test*.

| Provider | *Address* | *API key* | *Model* |
| --- | --- | --- | --- |
| *Claude (Anthropic)* | Leave empty. | Your Anthropic API key. | The model name as Anthropic spells it, for example `claude-opus-5-5`. |
| *OpenAI* | Leave empty for `https://api.openai.com/v1`. | Your OpenAI API key. | The model name from OpenAI. |
| *OpenRouter* | Leave empty for `https://openrouter.ai/api/v1`. | Your OpenRouter key. | Any model OpenRouter offers, for example `anthropic/claude-opus-5.5`. |
| *LiteLLM* | The address of your proxy, for example `https://litellm.example.ch/v1`. Required. | The key of the proxy. May stay empty if the proxy needs none. | The model name configured in the proxy. |
| *Microsoft Foundry (Azure)* | The endpoint of your resource, for example `https://my-resource.services.ai.azure.com`. Required. | The API key of the resource. | The name of your deployment, see below. |

The assistant is switched on as soon as a provider, a model and a key are saved (and an address, where one is required). *Off* as provider switches it off again. Then the AI buttons disappear from the records.

The key is only sent to the provider and the address it was entered for. If you choose another provider or *Off*, or change the address, the stored key is removed and must be entered again.

### Other services

Any service that speaks the OpenAI chat completions protocol works through the *OpenAI* or *LiteLLM* entry with its own address. Stellwerk calls `<address>/chat/completions` and sends the key as a bearer token. For *Claude (Anthropic)* an address is only needed if you reach the Claude API through a gateway of your own.

### Microsoft Foundry

With Foundry the field for the model is called *Deployment name*: enter the name you gave the deployment in Foundry, not the name of the model.

Some reasoning models accept function calling only on the Responses API (`/openai/v1/responses`), not on chat completions. When such a model says so, *Ask the ISMS* talks to it there from then on; nothing has to be set. Stellwerk asks the provider not to store these conversations: each request carries the whole conversation, with the model's reasoning in encrypted form. Text assistance and reviews keep using chat completions.

A Foundry resource offers two APIs, and Stellwerk picks one with the field *API*:

| *API* | Used for | Called at |
| --- | --- | --- |
| *Automatic* | The default. Uses the Claude API when the deployment name contains "claude", otherwise the OpenAI-compatible API. | |
| *Claude* | Claude deployments. | `<address>/anthropic` |
| *OpenAI-compatible (GPT, Llama, Mistral, …)* | All other models. | `<address>/openai/v1` |

Choose the API by hand if your Claude deployment has a name without "claude" in it, or the other way round.

Enter the address of the resource itself. If you paste it with the path of one of its APIs (ending in `/openai/...`, `/anthropic/...`, `/models` or `/api/projects/...`), the path is removed when saving.

## Testing

*Save and test* saves the settings and sends one short request to the model. If it answers, the message is "Connection works" with the model name. Otherwise the message says what went wrong:

| Message | Likely cause |
| --- | --- |
| The AI provider rejected the API key | Wrong key, or a key of another provider or resource. |
| The API key may not use this model | The key is valid but has no access to this model. |
| The AI provider does not know the model "…" | A typing error in the model name. With Foundry: the deployment name, not the model name, belongs here. |
| The AI provider could not be reached | Wrong address, no network route from the server, or a certificate that is not trusted. |
| … answered with a redirect (…) to …. Use the final address. | The address leads to another one, and redirects are not followed. Enter the address the message names, without the path that Stellwerk adds. |
| … is a link-local or metadata address and cannot be called | The address, or what its name resolves to, belongs to the machine or the cloud platform itself. Such addresses are never called, see [Security](../install/security.md#outgoing-requests-from-the-server). |
| The AI provider did not answer in time | No answer within two minutes. |
| The AI provider is rate limiting requests | Too many requests for your plan. Try again in a moment. |
| No AI connection is set up | Provider, model, key or a required address is missing. |
| The AI provider refused the request with tools for the model "…" | *Ask the ISMS* needs a model that supports function calling. The message ends with the provider's own reason. |

If your proxy or gateway uses a certificate of an internal certificate authority, upload its root under *Settings → Certificates* first, see [Trusted certificates](./certificates.md).

## What is sent to the provider

All calls are made by the server, never by the browser. The API key is stored encrypted, shown as `********` afterwards, and never leaves the server except to the provider.

**Text help on a field** sends:

- the text of the field, the label of the field and the instruction (for example "shorten"),
- and, if *Send the other fields and links of the record as context* is on: the register, the reference, the title and the status of the record, its other fields, the references and titles of up to 20 linked records the person may read, and the titles of up to 20 references to d.3 and TOPdesk.

**AI review** of a record and **Ask the ISMS** work on the content of the ISMS itself: the model receives a digest of the registers, frameworks, KPIs and gaps that the asking person may read. Both are only offered while the context switch is on.

What is never sent: attachments, passwords and other secrets of the settings, and records of registers the asking person may not read.

### The context switch and data protection

| *Send the other fields and links of the record as context* | Effect |
| --- | --- |
| On (default) | Text help knows the rest of the record and gives better results. *AI review* and *Ask the ISMS* are available. |
| Off | Only the text of the one field is sent. *AI review* and *Ask the ISMS* are not offered. |

An ISMS holds sensitive content: risks, weaknesses, incidents, sometimes personal data. Before you switch the assistant on:

- Choose a provider that your data protection rules and your contracts allow, and check where it processes data and whether it keeps or trains on it.
- If no outside provider is acceptable, point the assistant at a LiteLLM proxy in your own network with a model you host yourself.
- Tell your users what is sent, and that incident descriptions with personal data go to the provider when they use the assistant on such a field.

> [!NOTE]
> The assistant never changes anything by itself. Text suggestions are only taken over when the person accepts them, and changes proposed in *Ask the ISMS* are applied by the person, with that person's own permissions. See [Gap check and AI](../guide/gap-check-and-ai.md).

## Who can use it

- Text help needs the right to create or edit in the register of the record.
- *AI review* needs the right to read the record.
- *Ask the ISMS* needs the permission `ai.chat` (*AI chat: ask the ISMS*). It only sees what the person may read.
- Changes applied from *Ask the ISMS* run with the permissions of the person who applies them and are logged in the [audit log](./audit-log.md) as that person "(via AI assistant)".

### The permission for the chat

The chat is offered to everybody whose role holds `ai.chat`. Tick it under *Administration → Roles*, in the list *Other*. Like every permission it reaches people through their roles: directly, or through a group that carries the role.

| You want | Do this |
| --- | --- |
| The chat for one group only | Untick `ai.chat` in the other roles. Create a role, for example *AI chat*, with nothing but this permission, and give it to the group under *Administration → Groups*. Groups from single sign-on and SCIM work the same way. |
| The chat for nobody but administrators | Untick it in every role. *Administrator* holds everything and keeps it. |

Without the permission the entry *Ask the ISMS* is missing in the navigation, and a question sent directly to the API is refused. The entry is also missing for everybody while no provider is connected, or while *Send the other fields and links of the record as context* is off.

When the permission was introduced, every role that existed got it once, so nobody lost the chat by the update. A role you create later has it only when you tick it.

*Ask the ISMS* with changes switched on needs a model that supports tool calling. All Claude models and the current OpenAI models do. With a model that cannot, leave changes switched off: questions that only read work with any model.

## Limits

- One provider and one model for the whole installation.
- Text help takes up to 20,000 characters per field.
- Text help is limited to 30 requests per minute.
