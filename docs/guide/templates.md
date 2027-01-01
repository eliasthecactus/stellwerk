# Templates

*Governance* → *Templates* is a library of playbooks, plans and policies to start from, in German and English. Search it, read a template, and make a draft from it that you adapt. It also has [sets of entries](#sets-of-entries) for other registers, such as the threat catalogue. The library is public: [stellwerk-templates](https://github.com/eliasthecactus/stellwerk-templates) on GitHub, free to use (CC0).

> [!WARNING]
> A template is a start, not advice. Have somebody with the expertise read your document before you approve it, above all where it names legal deadlines and duties to report.

## Finding one

The search looks at titles, keywords and the full text in both languages, whatever language you work in. Every word has to be in the template. `loesegeld` finds *Lösegeld*, and the number of a control such as `A.5.24` or `5.24` finds the templates that belong to it. Next to the search you can narrow the list down to a register or a topic.

*From a template* in the list of a register opens the library for that register. The button is there when the library has something for it.

## Making a draft

Open a template, choose the language of the document and click *Use this template*. You get a new record in the register:

- status *Draft*, and you are the owner;
- the name of your organisation stands where the template names it (*Administration* → *Settings* → *General*);
- linked to the controls of Annex A the template names, if you may change records of the register and read controls.

What only you can know stands in double brackets and is highlighted, for example `[[name, phone]]`.

### Filling in the gaps

Right after you made the draft, the dialog *Fill in* opens. It shows each line of the document that has a gap, with a field in its place. *Later* closes it, and *Fill in* on the card *Template* opens it again as long as the document is a draft. You can also edit the text as usual.

Where a person is asked for, type part of a name and choose somebody. The name goes into the document, and the phone number if the gap asks for one:

- The users of Stellwerk are found, and the people of your Entra ID when the [Microsoft 365 connection](../admin/integrations.md#microsoft-365-graph) is on.
- Phone numbers come from Entra ID. Somebody with a mobile and an office number is listed once for each. If there is no number, that part stays open, for example `Anna Muster, [[phone]]`.
- You can type anything else instead, such as a company or a function.

Name and number are copied. When a number changes in Entra ID, the document does not: check the contacts at each review.

The card *Template* on the record counts what is still to be filled in. *Submit for review* works only when nothing is left: fill a gap in, or delete the line.

From then on the document is yours. It is reviewed, approved and printed like any other, see [Document control](./document-control.md).

## Sets of entries

A set fills a register with many small entries at once, for example the 47 elementary threats, typical processing activities or scenarios for exercises. Registers start empty, and nothing is added by itself.

1. Open the set and choose the language. The texts are added in this language.
2. Take out what does not concern you. All entries are chosen to begin with.
3. *Add to the register* creates the records. They have the first status of the register and no owner.

An entry counts as *There already* when the register has a record with the same title in German or English, or with the same code. It is left out, so you can come back later and add the rest. You need the permission to create records in the register.

The records are yours from then on. They have no link to the set: when a set gets a newer version, open it again and add what is new.

To change the language of entries you have not used yet, delete them in the register (tick them, then *Delete*) and add them again. Deleted records are in the recycle bin and do not count as there.

## When a template gets a newer version

Nothing changes by itself. There are two separate decisions, and both are yours:

1. **The library.** Every release of Stellwerk brings the library of its day along. Newer templates come only when an administrator asks for them, see below.
2. **Your document.** When the library has a newer version of the template a document was made from, the card *Template* on the document says so, with a word on what changed. The document stays as it is.

*Compare* shows your document next to the new version, field by field. Only fields that the template changed are listed.

| Choice | What happens |
| --- | --- |
| *Keep my text* | The field stays as it is. |
| *Bring both together* | Your changes and those of the template in one text. Where both changed the same lines, your text stays, and the text of the template is shown below so that you can decide. |
| *Take the new text* | The text of the template replaces yours. |

Stellwerk suggests the choice that loses nothing: the new text where you changed nothing, both together where it can, and otherwise your own text. Steps of a numbered list are numbered again when one is added.

*Take over the selection* changes the draft, and nothing else: it still has to be approved. For an approved document, start a revision first. If you discard that revision later, the newer version is offered again.

*Skip this version* hides the notice until there is another version. *Offer it again* brings it back.

## Getting newer templates

For this you need the permission `admin.settings`.

- *Check for new templates* asks GitHub, once, when you confirm it. You see which templates are new, changed or gone, and load the library only if you want to. Nothing about your organisation is sent: the server fetches one public file.
- *Load from a file* does the same without internet access. Download the file on another computer from `https://eliasthecactus.github.io/stellwerk-templates/v1/catalogue.json`.

Stellwerk never looks for templates on its own. The library is signed, and a file that was changed or was signed by somebody else is refused. So is a library older than the one you have. Loading one is recorded in the [audit log](../admin/audit-log.md).

The line at the bottom of the page says from when the library is and how it came here. Templates made for a newer version of Stellwerk are left out and counted there.
