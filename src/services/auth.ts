// Environment variables
const CLIENT_ID = import.meta.env.VITE_GOOGLE_DRIVE_CLIENT_ID;
const API_KEY = import.meta.env.VITE_GOOGLE_VISION_API_KEY; // Still needed for Vision API calls
const FOLDER_ID = import.meta.env.VITE_GOOGLE_DRIVE_FOLDER_ID;

// Scopes needed for Google Drive
const SCOPES = 'https://www.googleapis.com/auth/drive.readonly';

const TOKEN_STORAGE_KEY = 'google_auth_token_info';

interface StoredTokenInfo {
    access_token: string;
    expires_in: number; // Original duration in seconds
    received_at: number; // Timestamp (ms) when token was received
}

let tokenClient: google.accounts.oauth2.TokenClient | null = null;
let isInitialized = false;
let currentSignInStatus = false;
let listeners: Array<(signedIn: boolean) => void> = [];
let currentAccessToken: string | null = null;

/**
 * Initializes the Google Identity Services client for OAuth 2.0 flow.
 */
export function initializeGisClient(callback: () => void): void {
    if (!CLIENT_ID) {
        console.error("Missing VITE_GOOGLE_DRIVE_CLIENT_ID in .env file");
        // Handle error appropriately in UI if needed
        return;
    }

    tokenClient = google.accounts.oauth2.initTokenClient({
        client_id: CLIENT_ID,
        scope: SCOPES,
        callback: (tokenResponse) => {
            if (tokenResponse && tokenResponse.access_token) {
                console.log("Access Token received:", tokenResponse);
                storeTokenInfo(tokenResponse);
                currentAccessToken = tokenResponse.access_token;
                currentSignInStatus = true;
                notifyListeners(true);
            } else {
                console.error("Token response error or missing access_token:", tokenResponse);
                currentAccessToken = null;
                currentSignInStatus = false;
                notifyListeners(false);
            }
        },
        error_callback: (error) => {
            console.error('Token Client Error:', error);
            currentAccessToken = null;
            currentSignInStatus = false;
            notifyListeners(false);
        }
    });
    console.log("Google Identity Services Token Client initialized.");
    isInitialized = true;

    checkStoredSession();

    callback();
}

/**
 * Checks if there's a current access token available.
 * Note: This doesn't re-validate expiry here; expiry is checked by getValidStoredToken.
 */
function isTokenValid(): boolean {
    return !!currentAccessToken;
}

/**
 * Returns the current sign-in status based on token validity.
 */
export function getSignInStatus(): boolean {
    return currentSignInStatus;
}

/**
 * Adds a listener for sign-in state changes.
 */
export function addSignInListener(callback: (signedIn: boolean) => void): void {
    listeners.push(callback);
}

/**
 * Removes a listener for sign-in state changes.
 */
export function removeSignInListener(callback: (signedIn: boolean) => void): void {
    listeners = listeners.filter(listener => listener !== callback);
}

/**
 * Notifies all listeners about a change in sign-in state.
 */
function notifyListeners(isSignedIn: boolean): void {
    console.log("Notifying sign-in change:", isSignedIn);
    listeners.forEach(listener => listener(isSignedIn));
}

/**
 * Initiates the OAuth 2.0 flow to get an access token.
 */
export function requestAccessToken(): void {
    if (!tokenClient) {
        console.error("Token Client not initialized.");
        return;
    }
    console.log("Requesting new access token via tokenClient...");
    tokenClient.requestAccessToken({ prompt: '' });
}

/**
 * Revokes the current access token and signs the user out.
 */
export function signOut(): void {
    const tokenToRevoke = currentAccessToken;
    clearStoredToken();
    currentAccessToken = null;
    currentSignInStatus = false;

    if (tokenToRevoke && window.google?.accounts?.oauth2) {
        google.accounts.oauth2.revoke(tokenToRevoke, () => {
            console.log('Access token revoked.');
        });
    } else {
         console.log("No token to revoke or Google API not ready.");
    }

    if (window.gapi?.client) {
        window.gapi.client.setToken(null);
    }
    notifyListeners(false);
}

/**
 * Fetches image list from Google Drive using the obtained access token.
 */
export async function fetchImagesFromDrive(): Promise<Array<{ id: string; url: string; name: string; date: string }>> {
    if (!isTokenValid()) {
        console.warn("Cannot fetch images, access token is invalid or missing.");
        return [];
    }
    if (!FOLDER_ID) {
        console.error("Missing VITE_GOOGLE_DRIVE_FOLDER_ID for fetching images.");
        return [];
    }

    console.log("Fetching images from Google Drive folder:", FOLDER_ID);
    const allFiles: any[] = [];
    let pageToken: string | undefined = undefined;
    const baseUrl = "https://www.googleapis.com/drive/v3/files";
    const fields = 'nextPageToken, files(id, name, thumbnailLink, createdTime, imageMediaMetadata(time))';
    const query = `'${FOLDER_ID}' in parents and mimeType contains 'image/' and trashed = false`;

    try {
        do {
            const params = new URLSearchParams({
                q: query,
                fields: fields,
                pageSize: '100',
                orderBy: 'createdTime desc',
            });
            if (pageToken) {
                params.append('pageToken', pageToken);
            }

            const response = await fetch(`${baseUrl}?${params.toString()}`, {
                method: 'GET',
                headers: {
                    'Authorization': `Bearer ${currentAccessToken}`,
                    'Accept': 'application/json',
                },
            });

            if (!response.ok) {
                if (response.status === 401) {
                    console.error("Authorization error (401) fetching list. Token might be expired or invalid.");
                    clearStoredToken();
                    currentAccessToken = null;
                    currentSignInStatus = false;
                    notifyListeners(false);
                }
                const errorData = await response.json().catch(() => ({ message: response.statusText }));
                console.error('Error fetching files from Drive:', response.status, errorData);
                throw new Error(`Drive API Error: ${errorData?.error?.message || response.statusText}`);
            }

            const data = await response.json();
            console.log("Drive API list response page:", data);
            if (data.files && data.files.length > 0) {
                allFiles.push(...data.files);
            }
            pageToken = data.nextPageToken;

        } while (pageToken);

        console.log(`Found ${allFiles.length} total image files in Drive folder.`);

        if (allFiles.length === 0) {
            return [];
        }

        return allFiles.map(file => {
            const dateStr = file.imageMediaMetadata?.time || file.createdTime || new Date().toISOString();
            const dateObj = new Date(dateStr);
            const formattedDate = `${dateObj.getDate().toString().padStart(2, '0')}.${(dateObj.getMonth() + 1).toString().padStart(2, '0')}.${dateObj.getFullYear()}`;
            const thumbnailUrl = file.thumbnailLink ? file.thumbnailLink.replace(/=s\d+/, '=s400') : '';
            return {
                id: file.id || '',
                url: thumbnailUrl,
                name: file.name || 'Unknown',
                date: formattedDate,
            };
        }).filter(img => img.id && img.url);

    } catch (error) {
        console.error('Error during fetchImagesFromDrive execution:', error);
        return [];
    }
}

/**
 * Fetches the content of a Google Drive file as a Base64 string.
 */
export async function fetchImageContentAsBase64(fileId: string): Promise<string | null> {
    if (!isTokenValid()) {
        console.warn("Cannot fetch image content, access token is invalid or missing.");
        return null;
    }
    if (!fileId) {
        console.warn("Cannot fetch image content, fileId is missing.");
        return null;
    }

    console.log(`Fetching content for file ID: ${fileId}`);
    const url = `https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`;

    try {
        const response = await fetch(url, {
            method: 'GET',
            headers: {
                'Authorization': `Bearer ${currentAccessToken}`,
            },
        });

        if (!response.ok) {
             if (response.status === 401) {
                console.error(`Authorization error (401) fetching content for ${fileId}.`);
                clearStoredToken();
                currentAccessToken = null;
                currentSignInStatus = false;
                notifyListeners(false);
            }
            const errorText = await response.text();
            console.error(`Error fetching content for ${fileId}:`, response.status, errorText);
            throw new Error(`Drive API Error fetching content: ${response.status}`);
        }

        const blob = await response.blob();

        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onloadend = () => {
                const base64String = (reader.result as string)?.split(',')[1];
                if (base64String) {
                    resolve(base64String);
                } else {
                    console.error(`Failed to read base64 data for file ${fileId}`);
                    reject(new Error("Failed to convert blob to base64"));
                }
            };
            reader.onerror = (error) => {
                 console.error(`FileReader error for file ${fileId}:`, error);
                 reject(error);
            };
            reader.readAsDataURL(blob);
        });

    } catch (error) {
        console.error(`Error during fetchImageContentAsBase64 for ${fileId}:`, error);
        return null;
    }
}

// --- NEW: Store token info ---
function storeTokenInfo(tokenResponse: google.accounts.oauth2.TokenResponse) {
    const tokenInfo: StoredTokenInfo = {
        access_token: tokenResponse.access_token,
        expires_in: parseInt(tokenResponse.expires_in, 10),
        received_at: Date.now()
    };
    localStorage.setItem(TOKEN_STORAGE_KEY, JSON.stringify(tokenInfo));
    console.log("Token info stored in localStorage.");
}

// --- NEW: Get valid stored token ---
function getValidStoredToken(): string | null {
    const storedInfoRaw = localStorage.getItem(TOKEN_STORAGE_KEY);
    if (!storedInfoRaw) {
        return null;
    }

    try {
        const storedInfo: StoredTokenInfo = JSON.parse(storedInfoRaw);
        const now = Date.now();
        const expiryTime = storedInfo.received_at + (storedInfo.expires_in * 1000);

        const bufferSeconds = 60;
        if (now < expiryTime - (bufferSeconds * 1000)) {
            console.log("Valid stored token found.");
            currentAccessToken = storedInfo.access_token;

            if (window.gapi?.client) {
                 window.gapi.client.setToken({ access_token: storedInfo.access_token });
                 console.log("Set gapi client token from storage.");
            }
            return storedInfo.access_token;
        } else {
            console.log("Stored token is expired or invalid.");
            localStorage.removeItem(TOKEN_STORAGE_KEY);
            if (currentAccessToken === storedInfo.access_token) {
                 currentAccessToken = null;
            }
            return null;
        }
    } catch (error) {
        console.error("Error parsing stored token info:", error);
        localStorage.removeItem(TOKEN_STORAGE_KEY);
        currentAccessToken = null;
        return null;
    }
}

// --- NEW: Clear stored token ---
function clearStoredToken() {
    localStorage.removeItem(TOKEN_STORAGE_KEY);
    console.log("Stored token cleared from localStorage.");
}

// --- NEW: Function to check storage on load ---
export function checkStoredSession() {
    if (!isInitialized) {
        console.warn("Attempted to check stored session before GIS initialization.");
        return;
    }
    const storedToken = getValidStoredToken();
    const wasSignedIn = currentSignInStatus;
    currentSignInStatus = !!storedToken;

    if (currentSignInStatus && !wasSignedIn) {
        console.log("Setting sign-in status to true based on stored token.");
        notifyListeners(true);
    } else if (!currentSignInStatus && wasSignedIn) {
        console.log("Stored token invalid/expired, setting sign-in status to false.");
        notifyListeners(false);
    }
}