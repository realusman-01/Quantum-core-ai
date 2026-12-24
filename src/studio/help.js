// Contextual, read-only help for the Files panel. Never invoke the related action.
const studioFileToolHelp={
  projectName:["Project explorer",["Select a project from the Project menu at the top.","Tap a file to open and edit it. Use the search field to find a path, and + File to add one.","On mobile, use Files to return here or tap × to close the panel."],"Your workspace is saved locally; cloud and GitHub actions are separate."],
  newFile:["Create file",["Tap + File, then enter a project-relative path, for example src/app.js.","Confirm Create file. The empty file opens in the editor; add code and save."],"Nested paths work; you can keep up to 300 files per project."],
  fileFilter:["Find a file",["Type part of a file name or folder path in the search field.","Tap a result to open it, or use Enter and the arrow keys. Ctrl/Cmd + P opens search on desktop.","Clear the field to see all files again."],"Searching never changes or removes project files."],
  githubOpen:["GitHub repository",["Open GitHub and connect your own account if needed. Choose a repository and branch to inspect or import.","Edit the local project; review changes and choose an authorized branch before publishing."],"Private repositories require account authorization. Importing a project does not change its remote repository."],
  vercelOpen:["Vercel deployments",["Connect your Vercel account to list authorized projects, deployments and available build logs.","Choose a project or deployment and inspect its status."],"This connection is read-only. It does not automatically deploy your local files."],
  integrationsOpen:["Account integrations",["Choose a provider and connect your own account using the requested permissions.","Fetch authorized resources, select one and review its metadata. Send it to Ask only if you choose."],"Most connections are read-only; Supabase Write is a separately controlled pilot. Provider approval may be required."],
  versionsOpen:["History & deploy",["Save a checkpoint before making significant changes.","Open local history to inspect a version; review a restore or create a separate recovery copy.","Check deployment status for a linked GitHub project."],"Restoring local history does not automatically publish or deploy files."],
  commandPaletteOpen:["Command palette",["Open Commands or press Ctrl/Cmd + Shift + P on desktop.","Search for a workspace command, then select it or press Enter."],"Commands use the same safeguards as their matching buttons."],
  templatesOpen:["Project templates",["Open Templates and choose a starter that fits your project.","Review the starter and create a new local project, then edit its files."],"Your current project's files stay unchanged."],
  professionalSettingsOpen:["Editor settings",["Open Editor settings to adjust your editor preferences, such as text size, tab size or wrapping.","Save the preferences and return to your project."],"Settings are local to this browser and do not modify code files."],
  cloudOpen:["Cloud backup & sync",["Sign in, open Cloud backup, and review the eligible files before saving to a backup slot.","Enable automatic sync only for the project and slot you choose; a local save always comes first.","To recover on another device, sign in and restore a separate local copy."],"Credential-like files are filtered, but always review sensitive content. Sync does not publish to GitHub."],
  collabOpen:["Collaboration",["Review the files and create a private shared revision.","Invite a specific account ID as a Viewer or Editor. The recipient accepts the invitation.","Editors review changes before publishing; viewers can open local copies."],"Private revision sharing is not simultaneous keystroke editing. Revoking access cannot erase downloaded copies."],
  teamOpen:["Team workspaces",["Create a private team, then explicitly link an existing owned shared project.","Invite trusted account IDs and select Viewer or Editor roles. Accepted members inherit access to linked projects.","Open a separate team copy, edit locally and review before publishing a revision."],"Team access and direct sharing are separate. Linking alone never uploads local files."],
  liveCollabOpen:["Live updates",["Open a linked direct or team project copy, then tap Live updates and opt in.","Watch the authorized revision and active presence status. Use Review latest if the shared revision changes.","Stop monitoring whenever you want; it also expires automatically."],"No automatic file transfers or simultaneous keystroke editing; unsaved local work stays untouched."],
  syntaxOpen:["Check code",["Open Check code to inspect supported project files for syntax and diagnostics.","Read each reported location and fix the problem in the editor, or ask Build for a reviewed repair."],"Code checks do not guarantee complete runtime or security correctness."],
  visualOpen:["Visual Builder",["Open a static HTML file and choose Visual Builder.","Select a supported block. Drag a component onto it or use Insert before/after and Move up/down.","Review the Before/After source patch and tap Apply locally, or discard it. Run to see the page."],"Unsupported markup stays unchanged. This is a safe static HTML layout tool, not a freeform canvas."],
  terminalOpen:["Isolated terminal",["Choose Run script for a Node.js or Python entry file, or Test backend endpoint for a temporary local HTTP server.","Enter the command, review eligible files, and optionally set the HTTP path, method and expected status.","Tap Run to see bounded output or Stop to cancel."],"Free pilot limits apply. No public ports, unrestricted shell, external network or persistent backend hosting."],
  rename:["Rename project",["Select the project, tap Rename project and enter a new display name.","Confirm the rename; existing files remain unchanged."],"This changes the local display name, not a GitHub repository or cloud backup name."],
  renameFile:["Rename file",["Open the file you want to rename, then tap Rename file.","Enter its new relative path and confirm. Update imports, links and other references to the old path if needed."],"The file contents stay unchanged; remote repositories are not automatically updated."],
  deleteFile:["Delete file",["Select the correct file, tap Delete file and read the confirmation carefully.","Export a backup or save a checkpoint first if needed, then confirm only if you intend to remove it."],"This local deletion cannot be undone with the normal Delete action. At least one file must remain."],
  delete:["Delete project",["Select the correct project and export a backup first if you need it.","Tap Delete project, review the name and file count, and confirm only if you intend to remove the local project."],"This cannot be undone. It does not delete separate cloud backups, shared projects or GitHub repositories."]
};
function initStudioFileHelp(){
  const dialog=$("fileHelpDialog"),title=$("fileHelpTitle"),steps=$("fileHelpSteps"),note=$("fileHelpNote");
  let trigger=null;
  function makeHelp(id){
    const entry=studioFileToolHelp[id],b=document.createElement("button"),icon=document.createElement("span");
    b.type="button";b.className="file-help-icon";b.dataset.helpFor=id;
    b.title="How to use "+entry[0];b.setAttribute("aria-label",b.title);b.setAttribute("aria-haspopup","dialog");b.setAttribute("aria-controls",dialog.id);
    icon.className="file-help-glyph";icon.setAttribute("aria-hidden","true");icon.textContent="i";b.append(icon);
    b.addEventListener("click",()=>{if(document.querySelector("dialog[open]"))return;trigger=b;title.textContent=entry[0];steps.replaceChildren();for(const text of entry[1]){const li=document.createElement("li");li.textContent=text;steps.append(li);}note.textContent=entry[2];dialog.showModal();$("fileHelpClose").focus();});
    return b;
  }
  const foot=$("side").querySelector(".side-foot");
  for(const action of Array.from(foot.querySelectorAll(":scope > button[id]"))){if(!studioFileToolHelp[action.id])continue;const pair=document.createElement("div");pair.className="file-tool-pair";action.before(pair);pair.append(action,makeHelp(action.id));}
  $("newFile").after(makeHelp("newFile"));
  $("fileFilter").parentElement.append(makeHelp("fileFilter"));
  const name=$("projectName"),row=document.createElement("div");row.className="file-help-project-row";name.before(row);row.append(name,makeHelp("projectName"));
  dialog.addEventListener("close",()=>{if(trigger?.isConnected&&trigger.getClientRects().length)trigger.focus({preventScroll:true});trigger=null;});
}
initStudioFileHelp();
