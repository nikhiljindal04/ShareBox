import React from 'react'

function Footer() {
  return (
    <footer className="w-full border-t border-gray-300 shadow-inner bg-[var(--bg-color)] text-[var(--text-color)] py-6 px-4 flex flex-col md:flex-row items-center justify-between">
      <p className="text-center text-sm font-medium">
        Built with ❤️ by <span className="font-semibold">Nikhil Jindal's Team</span>
      </p>

      <div className="flex items-center gap-4 mt-4 md:mt-0">
        {/* LinkedIn */}
        <a
          href="https://www.linkedin.com/in/nikhil-jindal-40406628b/"
          target="_blank"
          rel="noopener noreferrer"
          className="hover:scale-110 transition-transform"
        >
          <img
            src="https://cdn-icons-png.flaticon.com/512/174/174857.png"
            alt="LinkedIn"
            className="w-6 h-6 grayscale hover:grayscale-0 transition duration-300"
          />
        </a>

        {/* GitHub */}
        <a
          href="https://github.com/nikhiljindal04"
          target="_blank"
          rel="noopener noreferrer"
          className="hover:scale-110 transition-transform"
        >
          <img
            src="https://cdn-icons-png.flaticon.com/512/733/733553.png"
            alt="GitHub"
            className="w-6 h-6 grayscale hover:grayscale-0 transition duration-300"
          />
        </a>

        {/* Email */}
        <a
          href="mailto:nikhiljindal2004@gmail.com"
          className="hover:scale-110 transition-transform"
        >
          <img
            src="https://cdn-icons-png.flaticon.com/512/732/732200.png"
            alt="Email"
            className="w-6 h-6 grayscale hover:grayscale-0 transition duration-300"
          />
        </a>
      </div>
    </footer>
  );
}


export default Footer
