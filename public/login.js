const role = new URLSearchParams(location.search).get("role");
const allowed = ["admin","kitchen"].includes(role) ? role : "admin";
document.getElementById("loginTitle").textContent = allowed === "admin" ? "Admin sign in" : "Kitchen sign in";
document.getElementById("loginForm").addEventListener("submit", async e => {
  e.preventDefault();
  const data = Object.fromEntries(new FormData(e.currentTarget));
  const response = await fetch("/api/login",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({...data,role:allowed})});
  const result = await response.json();
  if(!response.ok){document.getElementById("loginError").textContent=result.error||"Unable to sign in.";return;}
  location.href = allowed === "admin" ? "/admin.html" : "/kitchen.html";
});
