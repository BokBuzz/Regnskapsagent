import { fireEvent, render, screen } from "@testing-library/react";
import LoginPage from "./LoginPage";

const auth = { mode: "supabase", signIn: vi.fn(), signUp: vi.fn() };
vi.mock("../lib/auth", () => ({ useAuth: () => auth }));

test("passordet skjules og tømmes ved bytte til registrering, e-post beholdes", () => {
  render(<LoginPage />);
  const email = screen.getByLabelText("E-post");
  const password = screen.getByLabelText("Passord");
  fireEvent.change(email, { target: { value: "eksempel@example.org" } });
  fireEvent.change(password, { target: { value: "test" } });
  fireEvent.click(screen.getByRole("button", { name: "Vis passord" }));
  expect(password).toHaveAttribute("type", "text");
  fireEvent.click(screen.getByRole("button", { name: "Ny bruker" }));
  expect(email).toHaveValue("eksempel@example.org");
  expect(password).toHaveValue("");
  expect(password).toHaveAttribute("type", "password");
  expect(password).toHaveAttribute("minlength", "12");
  expect(password).toHaveAttribute("autocomplete", "new-password");
  expect(auth.signIn).not.toHaveBeenCalled();
  expect(auth.signUp).not.toHaveBeenCalled();
});

test("registrering viser svar til kunden og nullstiller meldingen ved innlogging", async () => {
  auth.signUp.mockResolvedValueOnce("Se etter en e-post.");
  render(<LoginPage />);
  fireEvent.click(screen.getByRole("button", { name: "Ny bruker" }));
  fireEvent.change(screen.getByLabelText("E-post"), { target: { value: "eksempel@example.org" } });
  fireEvent.change(screen.getByLabelText("Passord"), { target: { value: "bare et testfelt" } });
  fireEvent.click(screen.getByRole("button", { name: "Opprett konto" }));
  expect(await screen.findByText("Se etter en e-post.")).toBeVisible();
  expect(auth.signUp).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole("button", { name: "Logg inn" }));
  expect(screen.queryByText("Se etter en e-post.")).toBeNull();
  expect(screen.getByLabelText("Passord")).toHaveAttribute("autocomplete", "current-password");
});
