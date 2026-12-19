export function button(page, label) {
  return page.getByRole("button", { name: label, exact: true });
}

export function heading(page, label) {
  return page.getByRole("heading", { name: label, exact: true });
}

export async function signIn(page, email, password) {
  await heading(page, "Welcome back").waitFor();
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await button(page, "Sign in").click();
}

export async function openTask(page, title) {
  await button(page, title).press("Enter");
  await heading(page, title).waitFor();
}

export async function uploadEvidence(page, name, buffer, activate = async (page, label) => button(page, label).click()) {
  await page.getByLabel("Supporting file (up to 5 MB)").setInputFiles({ name, mimeType: "text/csv", buffer });
  await activate(page, "Upload evidence");
  await page.getByText("Evidence uploaded.", { exact: true }).waitFor();
}
