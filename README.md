# 10000beverages

A visual diary of beverages I drink, one at a time.

## What is this?

I'm documenting every unique beverage I consume through photographs. The images are stored in Google Drive and displayed here chronologically.

## Tech Stack

- React + TypeScript
- Vite
- Google Drive API for image storage

## View the Site

Visit [10000beverages.no](https://10000beverages.no)

## Features

- **Chronological Display**: Beverages are shown in the order they were consumed.
- **Responsive Gallery**: A responsive web design that adapts to any device, ensuring a great viewing experience on both mobiles and desktops.
- **Google Drive Integration**: Images are stored and managed in Google Drive, allowing for easy updates and management.

## Development

To set up the project locally, run the following commands:

```bash
npm install
npm run dev
```

This will install all necessary dependencies and start a local development server.

## Contributing

Contributions are welcome! If you have suggestions or improvements, please fork the repository and submit a pull request.

## License

This project is open-sourced under the MIT license. Feel free to use it as you wish.

## Setup

1. Get API keys:
   - Google Drive API key
   - Google Vision API key

2. Create `.env` file with:
```
VITE_GOOGLE_API_KEY=your_drive_api_key
VITE_GOOGLE_DRIVE_FOLDER_ID=your_folder_id
VITE_GOOGLE_VISION_API_KEY=your_vision_api_key
```

3. Install dependencies:
```bash
npm install
```

4. Run development server:
```bash
npm run dev
```
